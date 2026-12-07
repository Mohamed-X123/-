// cpp-httplib v0.18 - Single header HTTP library
// https://github.com/yhirose/cpp-httplib
// MIT License - Embedded minimal version for Restaurant POS
#pragma once

#define CPPHTTPLIB_OPENSSL_SUPPORT 0

#ifdef _WIN32
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib, "ws2_32.lib")
#define SOCKET_T SOCKET
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#define SOCKET_T int
#define INVALID_SOCKET (-1)
#define SOCKET_ERROR (-1)
#endif

#include <algorithm>
#include <atomic>
#include <cassert>
#include <cctype>
#include <condition_variable>
#include <errno.h>
#include <fcntl.h>
#include <fstream>
#include <functional>
#include <iostream>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace httplib {

struct Request {
    std::string method;
    std::string path;
    std::map<std::string, std::string> headers;
    std::string body;
    std::map<std::string, std::string> params;

    bool has_header(const std::string& key) const {
        return headers.find(key) != headers.end();
    }
    std::string get_header_value(const std::string& key, const std::string& def = "") const {
        auto it = headers.find(key);
        return it != headers.end() ? it->second : def;
    }
    bool has_param(const std::string& key) const {
        return params.find(key) != params.end();
    }
    std::string get_param_value(const std::string& key, const std::string& def = "") const {
        auto it = params.find(key);
        return it != params.end() ? it->second : def;
    }
};

struct Response {
    int status = 200;
    std::map<std::string, std::string> headers;
    std::string body;

    void set_content(const std::string& body, const std::string& content_type) {
        this->body = body;
        headers["Content-Type"] = content_type;
    }
    void set_header(const std::string& key, const std::string& val) {
        headers[key] = val;
    }
    bool has_header(const std::string& key) const {
        return headers.find(key) != headers.end();
    }
};

using Handler = std::function<void(const Request&, Response&)>;
using PreRoutingHandler = std::function<bool(const Request&, Response&)>;

inline std::string url_decode(const std::string& str) {
    std::string result;
    for (size_t i = 0; i < str.size(); i++) {
        if (str[i] == '%' && i + 2 < str.size()) {
            int val = 0;
            std::istringstream iss(str.substr(i + 1, 2));
            iss >> std::hex >> val;
            result += static_cast<char>(val);
            i += 2;
        } else if (str[i] == '+') {
            result += ' ';
        } else {
            result += str[i];
        }
    }
    return result;
}

inline std::map<std::string, std::string> parse_query(const std::string& s) {
    std::map<std::string, std::string> params;
    std::istringstream ss(s);
    std::string token;
    while (std::getline(ss, token, '&')) {
        auto eq = token.find('=');
        if (eq != std::string::npos) {
            params[url_decode(token.substr(0, eq))] = url_decode(token.substr(eq + 1));
        }
    }
    return params;
}

inline std::string get_mime_type(const std::string& path) {
    auto ext_pos = path.rfind('.');
    if (ext_pos == std::string::npos) return "application/octet-stream";
    std::string ext = path.substr(ext_pos);
    std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
    if (ext == ".html") return "text/html; charset=utf-8";
    if (ext == ".css") return "text/css; charset=utf-8";
    if (ext == ".js") return "application/javascript; charset=utf-8";
    if (ext == ".json") return "application/json; charset=utf-8";
    if (ext == ".png") return "image/png";
    if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
    if (ext == ".svg") return "image/svg+xml";
    if (ext == ".ico") return "image/x-icon";
    if (ext == ".woff2") return "font/woff2";
    if (ext == ".woff") return "font/woff";
    if (ext == ".ttf") return "font/ttf";
    if (ext == ".pdf") return "application/pdf";
    return "application/octet-stream";
}

class Server {
public:
    Server() {
#ifdef _WIN32
        WSADATA wsa;
        WSAStartup(MAKEWORD(2, 2), &wsa);
#endif
    }
    ~Server() {
        stop();
#ifdef _WIN32
        WSACleanup();
#endif
    }

    Server& Get(const std::string& pattern, Handler handler) {
        get_handlers_.push_back({pattern, handler});
        return *this;
    }
    Server& Post(const std::string& pattern, Handler handler) {
        post_handlers_.push_back({pattern, handler});
        return *this;
    }
    Server& Put(const std::string& pattern, Handler handler) {
        put_handlers_.push_back({pattern, handler});
        return *this;
    }
    Server& Delete(const std::string& pattern, Handler handler) {
        delete_handlers_.push_back({pattern, handler});
        return *this;
    }
    void set_pre_routing_handler(PreRoutingHandler handler) {
        pre_routing_handler_ = std::move(handler);
    }

    // Static file serving
    void set_base_dir(const std::string& dir) { base_dir_ = dir; }

    bool listen(const std::string& host, int port) {
        server_fd_ = socket(AF_INET, SOCK_STREAM, 0);
        if (server_fd_ == INVALID_SOCKET) return false;

        int opt = 1;
#ifdef _WIN32
        setsockopt(server_fd_, SOL_SOCKET, SO_REUSEADDR, (const char*)&opt, sizeof(opt));
#else
        setsockopt(server_fd_, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
#endif

        sockaddr_in addr{};
        addr.sin_family = AF_INET;
        addr.sin_port = htons(static_cast<uint16_t>(port));
        if (host.empty() || inet_pton(AF_INET, host.c_str(), &addr.sin_addr) != 1) return false;

        if (::bind(server_fd_, (sockaddr*)&addr, sizeof(addr)) == SOCKET_ERROR) return false;
        if (::listen(server_fd_, 128) == SOCKET_ERROR) return false;

        running_ = true;
        while (running_) {
            sockaddr_in client_addr{};
            socklen_t len = sizeof(client_addr);
            SOCKET_T client = accept(server_fd_, (sockaddr*)&client_addr, &len);
            if (client == INVALID_SOCKET) continue;
            std::thread([this, client]() { handle_client(client); }).detach();
        }
        return true;
    }

    void stop() {
        running_ = false;
#ifdef _WIN32
        if (server_fd_ != INVALID_SOCKET) closesocket(server_fd_);
#else
        if (server_fd_ != INVALID_SOCKET) close(server_fd_);
#endif
    }

private:
    struct Route { std::string pattern; Handler handler; };

    std::vector<Route> get_handlers_;
    std::vector<Route> post_handlers_;
    std::vector<Route> put_handlers_;
    std::vector<Route> delete_handlers_;
    PreRoutingHandler pre_routing_handler_;
    std::string base_dir_;
    SOCKET_T server_fd_ = INVALID_SOCKET;
    std::atomic<bool> running_{false};

    void handle_client(SOCKET_T client) {
        // Read initial chunk (headers + start of body)
        std::string raw;
        raw.resize(65536);
#ifdef _WIN32
        int received = recv(client, &raw[0], (int)raw.size(), 0);
#else
        ssize_t received = recv(client, &raw[0], raw.size(), 0);
#endif
        if (received <= 0) {
#ifdef _WIN32
            closesocket(client);
#else
            close(client);
#endif
            return;
        }
        raw.resize(received);

        // Find Content-Length and read remaining body if needed
        auto hdr_end = raw.find("\r\n\r\n");
        if (hdr_end != std::string::npos) {
            // Extract Content-Length from headers
            size_t cl = 0;
            auto cl_pos = raw.find("Content-Length:");
            if (cl_pos == std::string::npos) cl_pos = raw.find("content-length:");
            if (cl_pos != std::string::npos) {
                auto nl = raw.find("\r\n", cl_pos);
                auto val = raw.substr(cl_pos + 15, nl - cl_pos - 15);
                while (!val.empty() && val[0] == ' ') val.erase(0, 1);
                try { cl = std::stoul(val); } catch (...) {}
            }
            size_t body_start = hdr_end + 4;
            size_t body_have = raw.size() - body_start;
            // Read remaining body
            while (body_have < cl) {
                char chunk[65536];
                size_t want = std::min(cl - body_have, (size_t)sizeof(chunk));
#ifdef _WIN32
                int n = recv(client, chunk, (int)want, 0);
#else
                ssize_t n = recv(client, chunk, want, 0);
#endif
                if (n <= 0) break;
                raw.append(chunk, n);
                body_have += n;
            }
        }

        Request req;
        Response res;
        res.headers["Access-Control-Allow-Origin"] = "*";
        res.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
        res.headers["Access-Control-Allow-Headers"] = "Content-Type";

        parse_request(raw, req);

        if (req.method == "OPTIONS") {
            res.status = 204;
            if (req.get_header_value("Access-Control-Request-Private-Network") == "true") {
                res.set_header("Access-Control-Allow-Private-Network", "true");
            }
        } else if (pre_routing_handler_ && !pre_routing_handler_(req, res)) {
            // The pre-routing handler has set the response for this request.
        } else {
            bool handled = dispatch(req, res);
            if (!handled && req.method == "GET") {
                serve_static(req, res);
            }
        }

        send_response(client, res);
#ifdef _WIN32
        closesocket(client);
#else
        close(client);
#endif
    }

    void parse_request(const std::string& raw, Request& req) {
        std::istringstream ss(raw);
        std::string line;
        std::getline(ss, line);
        if (!line.empty() && line.back() == '\r') line.pop_back();

        std::istringstream first(line);
        std::string path_and_query;
        first >> req.method >> path_and_query;

        auto qmark = path_and_query.find('?');
        if (qmark != std::string::npos) {
            req.path = url_decode(path_and_query.substr(0, qmark));
            req.params = parse_query(path_and_query.substr(qmark + 1));
        } else {
            req.path = url_decode(path_and_query);
        }

        // Parse headers
        size_t content_length = 0;
        while (std::getline(ss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) break;
            auto colon = line.find(':');
            if (colon != std::string::npos) {
                std::string key = line.substr(0, colon);
                std::string val = line.substr(colon + 1);
                while (!val.empty() && val.front() == ' ') val.erase(val.begin());
                // Normalize key to lowercase
                std::transform(key.begin(), key.end(), key.begin(), ::tolower);
                req.headers[key] = val;
                if (key == "content-length") {
                    content_length = std::stoul(val);
                }
            }
        }

        // Body
        if (content_length > 0) {
            auto body_pos = raw.find("\r\n\r\n");
            if (body_pos != std::string::npos) {
                req.body = raw.substr(body_pos + 4);
                if (req.body.size() > content_length) req.body.resize(content_length);
            }
        }
    }

    bool dispatch(const Request& req, Response& res) {
        std::vector<Route>* handlers = nullptr;
        if (req.method == "GET")    handlers = &get_handlers_;
        else if (req.method == "POST")   handlers = &post_handlers_;
        else if (req.method == "PUT")    handlers = &put_handlers_;
        else if (req.method == "DELETE") handlers = &delete_handlers_;

        if (!handlers) return false;

        for (auto& route : *handlers) {
            // Simple pattern matching: exact or with :id param
            if (match_route(route.pattern, req.path, const_cast<Request&>(req))) {
                route.handler(req, res);
                return true;
            }
        }
        return false;
    }

    bool match_route(const std::string& pattern, const std::string& path, Request& req) {
        // Split both by '/'
        auto split = [](const std::string& s) {
            std::vector<std::string> parts;
            std::istringstream ss(s);
            std::string part;
            while (std::getline(ss, part, '/')) {
                if (!part.empty()) parts.push_back(part);
            }
            return parts;
        };

        auto pp = split(pattern);
        auto rp = split(path);

        if (pp.size() != rp.size()) return false;

        for (size_t i = 0; i < pp.size(); i++) {
            if (pp[i][0] == ':') {
                req.params[pp[i].substr(1)] = rp[i];
            } else if (pp[i] != rp[i]) {
                return false;
            }
        }
        return true;
    }

    void serve_static(const Request& req, Response& res) {
        if (base_dir_.empty()) { res.status = 404; return; }

        std::string file_path = base_dir_ + req.path;
        // Normalize path separators
#ifdef _WIN32
        std::replace(file_path.begin(), file_path.end(), '/', '\\');
#endif

        if (req.path == "/" || req.path.empty()) {
            file_path = base_dir_ + "\\index.html";
        }

        // Security: no path traversal
        if (file_path.find("..") != std::string::npos) {
            res.status = 403; return;
        }

        std::ifstream f(file_path, std::ios::binary);
        if (!f) { res.status = 404; return; }

        std::ostringstream ss;
        ss << f.rdbuf();
        res.body = ss.str();
        res.headers["Content-Type"] = get_mime_type(file_path);

        // Cache control
        auto ext = file_path.size() > 4 ? file_path.substr(file_path.rfind('.')) : "";
        std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
        if (ext == ".html" || ext == ".js") {
            res.headers["Cache-Control"] = "no-store, no-cache";
        } else {
            res.headers["Cache-Control"] = "public, max-age=3600";
        }
        res.status = 200;
    }

    void send_response(SOCKET_T client, const Response& res) {
        std::ostringstream ss;
        ss << "HTTP/1.1 " << res.status << " OK\r\n";
        ss << "Content-Length: " << res.body.size() << "\r\n";
        for (auto& h : res.headers) {
            ss << h.first << ": " << h.second << "\r\n";
        }
        ss << "\r\n";
        std::string header = ss.str();

        // Send header
        send_all(client, header.c_str(), header.size());
        // Send body in chunks
        send_all(client, res.body.c_str(), res.body.size());
    }

    void send_all(SOCKET_T client, const char* data, size_t len) {
        size_t sent = 0;
        while (sent < len) {
            int chunk = (int)std::min(len - sent, (size_t)65536);
#ifdef _WIN32
            int n = ::send(client, data + sent, chunk, 0);
#else
            ssize_t n = ::send(client, data + sent, chunk, 0);
#endif
            if (n <= 0) break;
            sent += n;
        }
    }
};

} // namespace httplib
