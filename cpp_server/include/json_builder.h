#pragma once
#include <string>
#include <sstream>
#include <vector>
#include <map>

// Minimal JSON builder — generates valid JSON strings
// Used to build API responses without external dependencies

namespace json {

inline std::string escape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 4);
    out += '"';
    for (unsigned char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n";  break;
            case '\r': out += "\\r";  break;
            case '\t': out += "\\t";  break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += c;
                }
        }
    }
    out += '"';
    return out;
}

// Check if string is valid JSON (starts with { or [ or " or is a number/bool/null)
inline bool is_raw_json(const std::string& s) {
    if (s.empty()) return false;
    char c = s[0];
    return c == '{' || c == '[' || c == '"' ||
           s == "null" || s == "true" || s == "false" ||
           (c == '-' || (c >= '0' && c <= '9'));
}

class Value {
public:
    enum Type { OBJECT, ARRAY, STRING, RAW };
    Type type;
    std::string raw;
    std::vector<std::pair<std::string, Value>> obj;
    std::vector<Value> arr;

    Value() : type(RAW), raw("null") {}
    explicit Value(const std::string& s) : type(STRING), raw(s) {}
    explicit Value(int v) : type(RAW), raw(std::to_string(v)) {}
    explicit Value(long long v) : type(RAW), raw(std::to_string(v)) {}
    explicit Value(double v) : type(RAW) {
        char buf[32];
        snprintf(buf, sizeof(buf), "%.6g", v);
        raw = buf;
    }
    explicit Value(bool v) : type(RAW), raw(v ? "true" : "false") {}

    static Value object() { Value v; v.type = OBJECT; return v; }
    static Value array()  { Value v; v.type = ARRAY;  return v; }
    static Value raw_json(const std::string& s) { Value v; v.type = RAW; v.raw = s; return v; }
    static Value null_val() { Value v; v.type = RAW; v.raw = "null"; return v; }

    Value& set(const std::string& key, Value val) {
        for (auto& p : obj) if (p.first == key) { p.second = val; return *this; }
        obj.push_back({key, val});
        return *this;
    }
    Value& push(Value val) { arr.push_back(val); return *this; }

    std::string str() const {
        switch (type) {
            case STRING: return escape(raw);
            case RAW:    return raw;
            case OBJECT: {
                std::string out = "{";
                for (size_t i = 0; i < obj.size(); i++) {
                    if (i) out += ',';
                    out += escape(obj[i].first) + ':' + obj[i].second.str();
                }
                return out + '}';
            }
            case ARRAY: {
                std::string out = "[";
                for (size_t i = 0; i < arr.size(); i++) {
                    if (i) out += ',';
                    out += arr[i].str();
                }
                return out + ']';
            }
        }
        return "null";
    }
};

// Helper: parse a JSON string that starts with [ or { — pass through as raw
inline Value from_db_json(const std::string& s) {
    if (s.empty()) return Value::raw_json("[]");
    if (s[0] == '[' || s[0] == '{') return Value::raw_json(s);
    return Value::raw_json("[]");
}

} // namespace json
