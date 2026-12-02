#pragma once

#include <algorithm>
#include <atomic>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>

#include "openai_api/server.hpp"

class BoardWeb {
public:
    using Json = nlohmann::json;

    BoardWeb(std::filesystem::path web_root, std::filesystem::path settings_file,
             std::string model, int context_capacity, int prompt_capacity,
             const std::string& system_prompt)
        : web_root_(std::move(web_root)), settings_file_(std::move(settings_file)),
          model_(std::move(model)), context_capacity_(context_capacity),
          prompt_capacity_(prompt_capacity),
          defaults_{{"system_prompt", system_prompt},
                    {"context_tokens", context_capacity_},
                    {"max_tokens", std::min(512, context_capacity_ - 1)},
                    {"enable_thinking", false}},
          settings_(defaults_) {
        if (std::filesystem::exists(settings_file_)) {
            std::ifstream input(settings_file_);
            Json saved;
            input >> saved;
            settings_ = validate(saved);
        }
    }

    void register_routes(openai_api::Server& server,
                         const std::shared_ptr<BoardWeb>& self) const {
        const auto serve = [&](const char* route, const char* filename, const char* mime) {
            std::ifstream file(web_root_ / filename, std::ios::binary);
            if (!file) throw std::runtime_error(std::string("Cannot open web asset: ") + filename);
            std::string body((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
            server.addGetRoute(route, [body = std::move(body), mime](const httplib::Request&, httplib::Response& response) {
                response.set_header("Cache-Control", "no-cache");
                response.set_header("X-Content-Type-Options", "nosniff");
                response.set_header("Content-Security-Policy",
                                    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
                response.set_content(body, mime);
            });
        };
        serve("/", "index.html", "text/html; charset=utf-8");
        serve("/app.js", "app.js", "text/javascript; charset=utf-8");
        serve("/style.css", "style.css", "text/css; charset=utf-8");

        server.addJsonRoute("GET", "/api/settings", [self](const Json&, Json& result) {
            result = self->configuration();
            return 200;
        });
        server.addJsonRoute("POST", "/api/settings", [self](const Json& body, Json& result) {
            if (const auto error = self->save_settings(body); !error.empty()) {
                result = {{"error", {{"message", error}, {"type", "settings_write_error"}}}};
                return 500;
            }
            result = self->configuration();
            return 200;
        });
        server.addJsonRoute("GET", "/api/status", [self](const Json&, Json& result) {
            result = self->status();
            return 200;
        });
    }

    Json settings() const {
        std::lock_guard<std::mutex> lock(settings_mutex_);
        return settings_;
    }

    int prompt_capacity() const { return prompt_capacity_; }

    void observe_rate(float rate) {
        if (std::isfinite(rate) && rate > 0) live_rate_.store(rate);
    }

    void record(const openai_api::OutputChunk::Usage& usage) {
        std::lock_guard<std::mutex> lock(metrics_mutex_);
        last_metrics_ = {{"decode_tps", positive(usage.decode_tps)},
                         {"prefill_tps", positive(usage.prefill_tps)},
                         {"ttft_ms", positive(usage.ttft_ms)},
                         {"prompt_tokens", usage.prompt_tokens},
                         {"completion_tokens", usage.completion_tokens}};
    }

    class ActiveRequest {
    public:
        explicit ActiveRequest(BoardWeb* web) : web_(web) {
            if (!web_) return;
            web_->live_rate_.store(0);
            web_->busy_.store(true);
        }
        ~ActiveRequest() {
            if (web_) web_->busy_.store(false);
        }
        ActiveRequest(const ActiveRequest&) = delete;
        ActiveRequest& operator=(const ActiveRequest&) = delete;
    private:
        BoardWeb* web_;
    };

private:
    static Json positive(float value) {
        return value > 0 && std::isfinite(value) ? Json(value) : Json(nullptr);
    }

    Json validate(const Json& values) const {
        if (!values.is_object()) throw std::invalid_argument("配置必须是 JSON 对象");
        Json result = defaults_;
        for (auto it = values.begin(); it != values.end(); ++it) {
            if (!defaults_.contains(it.key())) throw std::invalid_argument("未知配置项 " + it.key());
            result[it.key()] = it.value();
        }
        const auto& prompt = result.at("system_prompt");
        if (!prompt.is_string() || prompt.get_ref<const std::string&>().size() > 8192)
            throw std::invalid_argument("系统提示词最多 8192 字节");
        const auto& context = result.at("context_tokens");
        if (!context.is_number_integer() || context < 64 || context > context_capacity_)
            throw std::invalid_argument("上下文长度必须在 64 至 " + std::to_string(context_capacity_) + " 之间");
        const auto& output = result.at("max_tokens");
        if (!output.is_number_integer() || output < 1 || output >= context)
            throw std::invalid_argument("最大生成长度必须大于 0 且小于上下文长度");
        if (!result.at("enable_thinking").is_boolean())
            throw std::invalid_argument("思考模式必须是布尔值");
        return result;
    }

    std::string save_settings(const Json& values) {
        Json checked = validate(values);
        std::lock_guard<std::mutex> lock(settings_mutex_);
        auto temporary = settings_file_;
        temporary += ".tmp";
        std::ofstream output(temporary, std::ios::trunc);
        output << checked.dump(2) << '\n';
        output.close();
        if (!output) return "无法写入板端配置文件";
        std::error_code error;
        std::filesystem::rename(temporary, settings_file_, error);
        if (error) return "无法更新板端配置文件";
        settings_ = std::move(checked);
        return {};
    }

    Json configuration() const {
        return {{"model", model_}, {"settings", settings()},
                {"limits", {{"context_tokens", context_capacity_},
                            {"prompt_tokens", prompt_capacity_}}}};
    }

    static Json memory() {
        int64_t total = 0;
        int64_t available = -1;
        std::ifstream info("/proc/meminfo");
        std::string line;
        while (std::getline(info, line)) {
            if (line.rfind("MemTotal:", 0) == 0) std::istringstream(line.substr(9)) >> total;
            if (line.rfind("MemAvailable:", 0) == 0) std::istringstream(line.substr(13)) >> available;
            if (total > 0 && available >= 0) break;
        }
        if (total <= 0 || available < 0 || available > total) return nullptr;
        return {{"total_kib", total}, {"used_kib", total - available},
                {"percent", 100.0 * (total - available) / total}};
    }

    static Json cmm_memory() {
        std::ifstream info("/proc/ax_proc/mem_cmm_info");
        static const std::regex totals(R"(total size=([0-9]+)KB[^,]*,used=([0-9]+)KB)");
        std::string line;
        while (std::getline(info, line)) {
            std::smatch match;
            if (!std::regex_search(line, match, totals)) continue;
            const auto total = std::stoll(match[1]);
            const auto used = std::stoll(match[2]);
            if (total > 0 && used <= total)
                return {{"total_kib", total}, {"used_kib", used}, {"percent", 100.0 * used / total}};
        }
        return nullptr;
    }

    Json status() const {
        Json last;
        {
            std::lock_guard<std::mutex> lock(metrics_mutex_);
            last = last_metrics_;
        }
        return {{"model", model_}, {"npu_mode", "full"}, {"busy", busy_.load()},
                {"memory", memory()}, {"cmm_memory", cmm_memory()},
                {"live_decode_tps", positive(live_rate_.load())},
                {"last_generation", std::move(last)}};
    }

    const std::filesystem::path web_root_;
    const std::filesystem::path settings_file_;
    const std::string model_;
    const int context_capacity_;
    const int prompt_capacity_;
    const Json defaults_;
    mutable std::mutex settings_mutex_;
    Json settings_;
    mutable std::mutex metrics_mutex_;
    Json last_metrics_;
    std::atomic<bool> busy_{false};
    std::atomic<float> live_rate_{0};
};
