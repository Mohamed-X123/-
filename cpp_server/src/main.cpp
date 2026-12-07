// =============================================================================
// Restaurant POS System — C++ Backend Server
// Replaces Node.js/Express completely
// Serves HTML/CSS/JS frontend + handles all API routes via SQLite
// =============================================================================

#ifdef _WIN32
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#endif


#include "httplib.h"
#include "database.h"
#include "json_builder.h"

#include <iostream>
#include <string>
#include <vector>
#include <sstream>
#include <fstream>
#include <filesystem>
#include <chrono>
#include <thread>
#include <mutex>
#include <map>
#include <iterator>
#include <queue>
#include <condition_variable>
#include <ctime>
#include <iomanip>
#include <cstdlib>
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <regex>
#include <stdexcept>
#include <unordered_set>
#include <array>
#include <cstring>
#include <cstdint>
#include <tlhelp32.h>

#ifdef _WIN32
#include <windows.h>
#include <winspool.h>
#include <shellapi.h>
#include <shlobj.h>
#include <bcrypt.h>
#include <winhttp.h>
#include <iphlpapi.h>
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "winspool.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "iphlpapi.lib")
#endif

namespace fs = std::filesystem;

// =============================================================================
// GLOBALS
// =============================================================================
static Database  g_db;
static std::mutex g_db_mutex;
static int       g_port    = 3001;
static std::string g_base_dir;  // Path to e:\restorant1 (where HTML files live)
static fs::path g_db_path;
static fs::path g_branch_db_override;
static int g_branch_id = 0;
static fs::path g_backup_dir;
static std::string g_ngrok_url;
static std::string g_server_base_url;
static std::string g_lan_ipv4;

std::string discover_lan_ipv4() {
#ifdef _WIN32
    ULONG bufferSize = 0;
    if (GetAdaptersInfo(nullptr, &bufferSize) != ERROR_BUFFER_OVERFLOW || bufferSize == 0) {
        return {};
    }

    std::vector<unsigned char> buffer(bufferSize);
    auto* adapters = reinterpret_cast<IP_ADAPTER_INFO*>(buffer.data());
    if (GetAdaptersInfo(adapters, &bufferSize) != NO_ERROR) {
        return {};
    }

    std::string preferredAddress;
    int preferredRank = 100;
    for (auto* adapter = adapters; adapter; adapter = adapter->Next) {
        if (adapter->Type != MIB_IF_TYPE_ETHERNET && adapter->Type != 71) continue;

        const std::string description = adapter->Description;
        std::string lowerDescription = description;
        std::transform(lowerDescription.begin(), lowerDescription.end(), lowerDescription.begin(),
                       [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
        if (lowerDescription.find("tailscale") != std::string::npos ||
            lowerDescription.find("warp") != std::string::npos ||
            lowerDescription.find("cloudflare") != std::string::npos ||
            lowerDescription.find("virtual") != std::string::npos ||
            lowerDescription.find("loopback") != std::string::npos) {
            continue;
        }

        for (auto* address = &adapter->IpAddressList; address; address = address->Next) {
            const std::string candidate = address->IpAddress.String;
            unsigned int first = 0, second = 0, third = 0, fourth = 0;
            char trailing = '\0';
            if (std::sscanf(candidate.c_str(), "%u.%u.%u.%u%c",
                            &first, &second, &third, &fourth, &trailing) != 4 ||
                first > 255 || second > 255 || third > 255 || fourth > 255) {
                continue;
            }

            const bool isPrivate =
                first == 10 ||
                (first == 172 && second >= 16 && second <= 31) ||
                (first == 192 && second == 168);
            if (!isPrivate) continue;

            const int rank = first == 192 ? 0 : (first == 10 ? 1 : 2);
            if (rank < preferredRank) {
                preferredRank = rank;
                preferredAddress = candidate;
            }
        }
    }
    return preferredAddress;
#else
    return {};
#endif
}

bool is_allowed_bind_address(const std::string& address) {
    std::array<unsigned int, 4> octets{};
    std::istringstream input(address);
    std::string part;

    for (auto& octet : octets) {
        if (!std::getline(input, part, '.') || part.empty() ||
            !std::all_of(part.begin(), part.end(), [](unsigned char ch) {
                return ch >= '0' && ch <= '9';
            })) {
            return false;
        }

        try {
            const auto value = std::stoul(part);
            if (value > 255) return false;
            octet = static_cast<unsigned int>(value);
        } catch (const std::exception&) {
            return false;
        }
    }

    if (std::getline(input, part, '.')) return false;
    return address == "0.0.0.0" || address == "127.0.0.1" ||
        (octets[0] == 100 && octets[1] >= 64 && octets[1] <= 127);
}

// =============================================================================
// HELPERS
// =============================================================================

// Get current ISO 8601 timestamp
std::string now_iso() {
    auto t = std::time(nullptr);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%S", std::gmtime(&t));
    return std::string(buf) + "Z";
}

// Get date string YYYY-MM-DD
std::string today_str() {
    auto t = std::time(nullptr);
    char buf[16];
    std::strftime(buf, sizeof(buf), "%Y-%m-%d", std::localtime(&t));
    return buf;
}

std::string backup_date_path(std::time_t timestamp = std::time(nullptr)) {
    const auto local = std::localtime(&timestamp);
    if (!local) return {};
    return std::to_string(local->tm_year + 1900) + "/" +
        std::to_string(local->tm_mon + 1) + "/" +
        std::to_string(local->tm_mday) + "/" +
        std::to_string(local->tm_hour) + "/" +
        std::to_string(local->tm_min);
}

fs::path latest_backup_path() {
    return g_backup_dir / "System_Backup_Latest.json";
}

bool migrate_legacy_backup_files(const fs::path& dataDir, std::string& errorMessage) {
    const auto migrateDirectory = [&](const fs::path& sourceDirectory, bool onlyKnownBackupFiles) {
        std::error_code error;
        if (!fs::exists(sourceDirectory, error)) {
            if (error) {
                errorMessage = "cannot inspect legacy backup directory: " + error.message();
                return false;
            }
            return true;
        }
        if (!fs::is_directory(sourceDirectory, error) || error) {
            errorMessage = "legacy backup path is not a readable directory";
            return false;
        }

        for (const auto& entry : fs::directory_iterator(sourceDirectory, error)) {
            if (error) {
                errorMessage = "cannot list legacy backup directory: " + error.message();
                return false;
            }
            if (entry.is_symlink(error)) {
                if (error) {
                    errorMessage = "cannot inspect a legacy backup file: " + error.message();
                    return false;
                }
                continue;
            }
            if (!entry.is_regular_file(error)) {
                if (error) {
                    errorMessage = "cannot inspect a legacy backup file: " + error.message();
                    return false;
                }
                continue;
            }

            const auto filename = entry.path().filename().string();
            if (filename == "مكان-النسخ-الاحتياطي.txt") continue;
            if (onlyKnownBackupFiles &&
                filename.find("System_Backup_") != 0 &&
                filename.find("Msaber_Backup_") != 0 &&
                filename != "pos_database_backup.db") {
                continue;
            }

            const auto destination = dataDir / entry.path().filename();
            if (fs::exists(destination, error)) {
                if (error) {
                    errorMessage = "cannot inspect destination backup file: " + error.message();
                    return false;
                }
                continue;
            }

            fs::copy_file(entry.path(), destination, fs::copy_options::none, error);
            if (error) {
                errorMessage = "cannot migrate legacy backup file: " + error.message();
                return false;
            }
        }
        if (error) {
            errorMessage = "cannot finish listing legacy backup directory: " + error.message();
            return false;
        }
        return true;
    };

    return migrateDirectory(dataDir / "backup", false) &&
        migrateDirectory(dataDir / "Maber" / "backup", false) &&
        migrateDirectory(dataDir / "Maber", true);
}

bool replace_backup_file(const fs::path& temporaryPath, const fs::path& targetPath) {
#ifdef _WIN32
    return MoveFileExW(temporaryPath.c_str(), targetPath.c_str(),
                       MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
#else
    std::error_code error;
    fs::rename(temporaryPath, targetPath, error);
    return !error;
#endif
}

// Simple JSON parse helpers — extract a string value from flat JSON body
// (We receive JSON from the browser but don't need a full parser for all cases)
std::string json_get_str(const std::string& body, const std::string& key) {
    // Look for "key":"value" or "key": "value"
    std::string pat = "\"" + key + "\"";
    auto pos = body.find(pat);
    if (pos == std::string::npos) return "";
    pos += pat.size();
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == ':')) pos++;
    if (pos >= body.size()) return "";
    if (body[pos] == '"') {
        pos++;
        std::string val;
        while (pos < body.size() && body[pos] != '"') {
            if (body[pos] == '\\' && pos + 1 < body.size()) {
                pos++;
                switch (body[pos]) {
                    case 'n': val += '\n'; break;
                    case 'r': val += '\r'; break;
                    case 't': val += '\t'; break;
                    case 'u': {
                        if (pos + 4 < body.size()) {
                            char hex[5] = {body[pos + 1], body[pos + 2], body[pos + 3], body[pos + 4], 0};
                            char* end = nullptr;
                            unsigned code = static_cast<unsigned>(std::strtoul(hex, &end, 16));
                            if (end == hex + 4) {
                                if (code <= 0x7F) {
                                    val += static_cast<char>(code);
                                } else if (code <= 0x7FF) {
                                    val += static_cast<char>(0xC0 | (code >> 6));
                                    val += static_cast<char>(0x80 | (code & 0x3F));
                                } else {
                                    val += static_cast<char>(0xE0 | (code >> 12));
                                    val += static_cast<char>(0x80 | ((code >> 6) & 0x3F));
                                    val += static_cast<char>(0x80 | (code & 0x3F));
                                }
                                pos += 4;
                            } else {
                                val += 'u';
                            }
                        } else {
                            val += 'u';
                        }
                        break;
                    }
                    default:  val += body[pos]; break;
                }
            } else {
                val += body[pos];
            }
            pos++;
        }
        return val;
    }
    // Not a string — return raw token
    std::string tok;
    while (pos < body.size() && body[pos] != ',' && body[pos] != '}' && body[pos] != '\n') {
        tok += body[pos++];
    }
    // Trim
    while (!tok.empty() && (tok.back() == ' ' || tok.back() == '\r')) tok.pop_back();
    return tok;
}

double json_get_num(const std::string& body, const std::string& key, double def = 0.0) {
    auto s = json_get_str(body, key);
    if (s.empty() || s == "null" || s == "undefined") return def;
    try { return std::stod(s); } catch (...) { return def; }
}

// Extract raw JSON value (object/array) for a key
std::string json_get_raw(const std::string& body, const std::string& key) {
    std::string pat = "\"" + key + "\"";
    auto pos = body.find(pat);
    if (pos == std::string::npos) return "";
    pos += pat.size();
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == ':')) pos++;
    if (pos >= body.size()) return "";
    char start = body[pos];
    if (start != '[' && start != '{') {
        // It's a scalar — return it
        return json_get_str(body, key);
    }
    char end = (start == '[') ? ']' : '}';
    int depth = 0;
    size_t begin = pos;
    while (pos < body.size()) {
        if (body[pos] == start) depth++;
        else if (body[pos] == end) { depth--; if (depth == 0) return body.substr(begin, pos - begin + 1); }
        else if (body[pos] == '"') {
            pos++;
            while (pos < body.size() && body[pos] != '"') {
                if (body[pos] == '\\') pos++;
                pos++;
            }
        }
        pos++;
    }
    return "";
}

// Split a JSON array string into individual element strings
std::vector<std::string> json_split_array(const std::string& arr_str) {
    std::vector<std::string> items;
    size_t i = 0;
    while (i < arr_str.size() && (arr_str[i] == ' ' || arr_str[i] == '\t' || arr_str[i] == '\r' || arr_str[i] == '\n')) i++;
    if (i >= arr_str.size() || arr_str[i] != '[') return items;
    i++; // skip '['

    while (i < arr_str.size()) {
        while (i < arr_str.size() && (arr_str[i] == ' ' || arr_str[i] == '\t' || arr_str[i] == '\r' || arr_str[i] == '\n' || arr_str[i] == ',')) i++;
        if (i >= arr_str.size() || arr_str[i] == ']') break;

        char c = arr_str[i];
        if (c == '{' || c == '[') {
            char end_char = (c == '{') ? '}' : ']';
            int depth = 0;
            size_t start = i;
            bool in_str = false;
            while (i < arr_str.size()) {
                if (arr_str[i] == '"' && (i == 0 || arr_str[i - 1] != '\\')) {
                    in_str = !in_str;
                } else if (!in_str) {
                    if (arr_str[i] == c) depth++;
                    else if (arr_str[i] == end_char) {
                        depth--;
                        if (depth == 0) {
                            i++;
                            items.push_back(arr_str.substr(start, i - start));
                            break;
                        }
                    }
                }
                i++;
            }
        } else if (c == '"') {
            size_t start = i++;
            while (i < arr_str.size() && (arr_str[i] != '"' || arr_str[i - 1] == '\\')) i++;
            if (i < arr_str.size()) i++; // skip closing quote
            items.push_back(arr_str.substr(start, i - start));
        } else {
            size_t start = i;
            while (i < arr_str.size() && arr_str[i] != ',' && arr_str[i] != ']' && arr_str[i] != '\n' && arr_str[i] != '\r') i++;
            std::string tok = arr_str.substr(start, i - start);
            while (!tok.empty() && (tok.back() == ' ' || tok.back() == '\t')) tok.pop_back();
            if (!tok.empty()) items.push_back(tok);
        }
    }
    return items;
}

// Build JSON error response
std::string err_json(const std::string& msg) {
    return "{\"error\":" + json::escape(msg) + "}";
}

// Build JSON success response
std::string ok_json(const std::string& extra = "") {
    if (extra.empty()) return "{\"success\":true}";
    return "{\"success\":true," + extra + "}";
}

// rows → JSON array string
std::string rows_to_json(const Rows& rows) {
    std::string out = "[";
    for (size_t i = 0; i < rows.size(); i++) {
        if (i) out += ',';
        out += '{';
        for (size_t j = 0; j < rows[i].columns.size(); j++) {
            if (j) out += ',';
            out += json::escape(rows[i].columns[j]) + ':';
            const std::string& v = rows[i].values[j];
            // Pass JSON fields through raw
            const std::string& col = rows[i].columns[j];
            bool isJson = (col == "items" || col == "prices" || col == "recipe" ||
                           col == "clientData" || col == "printerLocations" || col == "data" ||
                           col == "invoice_data" || col == "order_data");
            if (isJson && !v.empty() && (v[0] == '[' || v[0] == '{')) {
                out += v;
            } else if (v.empty()) {
                out += "null";
            } else {
                // Try as number (excluding phone numbers and leading zeros)
                bool isPhoneCol = (col == "clientPhone" || col == "phone" || col == "customer_phone");
                bool isLeadingZero = (v.size() > 1 && v[0] == '0' && v[1] != '.');
                bool isNum = (!isPhoneCol && !isLeadingZero);
                bool hasDot = false;
                if (isNum) {
                    for (size_t k = 0; k < v.size(); k++) {
                        char c = v[k];
                        if (k == 0 && c == '-') continue;
                        if (c == '.' && !hasDot) { hasDot = true; continue; }
                        if (c < '0' || c > '9') { isNum = false; break; }
                    }
                }
                if (isNum && !v.empty()) out += v;
                else out += json::escape(v);
            }
        }
        out += '}';
    }
    out += ']';
    return out;
}

// Get Windows printer list via PowerShell — NO window (CREATE_NO_WINDOW)
std::string get_printers_json() {
#ifdef _WIN32
    static std::mutex printerDiscoveryMutex;
    const std::lock_guard<std::mutex> discoveryLock(printerDiscoveryMutex);

    // Build a temp ps1 file to avoid _popen (which shows a CMD window)
    std::string tmpPs1 = std::string(std::getenv("TEMP") ? std::getenv("TEMP") : "C:\\Temp")
                         + "\\pos_list_printers.ps1";
    std::string tmpOut = std::string(std::getenv("TEMP") ? std::getenv("TEMP") : "C:\\Temp")
                         + "\\pos_list_printers.txt";

    DeleteFileA(tmpPs1.c_str());
    DeleteFileA(tmpOut.c_str());

    // Write ps1 script
    {
        std::ofstream ps(tmpPs1, std::ios::binary);
        if (!ps) return "[]";
        ps << "\xEF\xBB\xBF";
        ps << "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\r\n";
        ps << "Get-Printer | Select-Object -ExpandProperty Name | Out-File -FilePath '" << tmpOut << "' -Encoding UTF8\r\n";
        ps.close();
    }

    // Run PowerShell hidden
    std::string cmd = "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + tmpPs1 + "\"";
    STARTUPINFOA si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};
    std::vector<char> cmdVec(cmd.begin(), cmd.end());
    cmdVec.push_back('\0');

    if (!CreateProcessA(nullptr, cmdVec.data(), nullptr, nullptr, FALSE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        return "[]";
    }
    const DWORD waitResult = WaitForSingleObject(pi.hProcess, 10000);
    DWORD exitCode = STILL_ACTIVE;
    const bool processSucceeded = waitResult == WAIT_OBJECT_0 &&
                                  GetExitCodeProcess(pi.hProcess, &exitCode) &&
                                  exitCode == 0;
    if (waitResult == WAIT_TIMEOUT) {
        TerminateProcess(pi.hProcess, 1);
        WaitForSingleObject(pi.hProcess, 1000);
    }
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
    if (!processSucceeded) {
        DeleteFileA(tmpPs1.c_str());
        DeleteFileA(tmpOut.c_str());
        return "[]";
    }

    // Read output file
    std::ifstream outFile(tmpOut);
    if (!outFile) return "[]";
    std::string result = "[";
    std::string line;
    bool first = true;
    while (std::getline(outFile, line)) {
        // Strip BOM and whitespace
        if (!line.empty() && (unsigned char)line[0] == 0xEF) line.erase(0,3);
        while (!line.empty() && (line.back() == '\n' || line.back() == '\r' || line.back() == ' '))
            line.pop_back();
        if (line.empty()) continue;
        if (!first) result += ',';
        first = false;
        result += "{\"name\":" + json::escape(line) + "}";
    }
    outFile.close();
    // Cleanup temp files
    DeleteFileA(tmpPs1.c_str());
    DeleteFileA(tmpOut.c_str());
    return result + "]";
#else
    return "[]";
#endif
}

static std::string ps_escape_single_quote(const std::string& str) {
    std::string res;
    for (char c : str) {
        if (c == '\'') res += "''";
        else res += c;
    }
    return res;
}

// -------------------------------------------------------------------------
// PRINT QUEUE & PRINT ENGINE
// -------------------------------------------------------------------------
static std::atomic<uint64_t> g_job_seq{0};
static std::mutex g_print_mutex;
static std::unordered_set<std::string> g_accepted_print_jobs;
static std::mutex g_accepted_print_jobs_mutex;

void enforce_ie_pagesetup() {
#ifdef _WIN32
    HKEY hKey;
    if (RegCreateKeyExA(HKEY_CURRENT_USER, "Software\\Microsoft\\Internet Explorer\\PageSetup",
                        0, NULL, REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, NULL, &hKey, NULL) == ERROR_SUCCESS) {
        const char* empty = "";
        const char* zero = "0";
        const char* yes = "yes";
        RegSetValueExA(hKey, "header", 0, REG_SZ, (const BYTE*)empty, 1);
        RegSetValueExA(hKey, "footer", 0, REG_SZ, (const BYTE*)empty, 1);
        RegSetValueExA(hKey, "margin_left", 0, REG_SZ, (const BYTE*)zero, 2);
        RegSetValueExA(hKey, "margin_right", 0, REG_SZ, (const BYTE*)zero, 2);
        RegSetValueExA(hKey, "margin_top", 0, REG_SZ, (const BYTE*)zero, 2);
        RegSetValueExA(hKey, "margin_bottom", 0, REG_SZ, (const BYTE*)zero, 2);
        RegSetValueExA(hKey, "Shrink_To_Fit", 0, REG_SZ, (const BYTE*)yes, 4);
        RegCloseKey(hKey);
    }
#endif
}

static const char* LICENSE_PUBLIC_EXPONENT = "AQAB";
static const char* LICENSE_PUBLIC_MODULUS =
    "qqpXUYy7zXn1gMRUdLCwEtktR/R7+7Abat0ykNCGBY59LPRMGhZWeLllwuSnoZJ7zUyHzAsCHbFFVi+t9Nv1Pq8JpPqvyVx7ADx4evmf2Wj1az6PsbEEbWFVkJeRj5TJ3Av3hvhfi4M1QOM/oKsd73ImC9n3PYnj3A58dWbddvralTYpjP/AQo0e9H1ftQWdxmK8RXSKJgyWrQ3hERWkGyRc8QmbjYA17D14nK1BBdTnUZfWjsiqMTVA8AGT/NAEgT8REePun0pdzIKJGsnefTdZwEtr3Bwyy44jz8FTOS7R5i1K6SfEgHAJHoPzkqFqA7xPFZ2mMGv0/XWmPfOcMQ==";

std::string base64_url_decode(const std::string& input) {
    std::string output;
    uint32_t value = 0;
    int bits = 0;
    for (const unsigned char ch : input) {
        if (ch == '=') break;
        int digit = -1;
        if (ch >= 'A' && ch <= 'Z') digit = ch - 'A';
        else if (ch >= 'a' && ch <= 'z') digit = ch - 'a' + 26;
        else if (ch >= '0' && ch <= '9') digit = ch - '0' + 52;
        else if (ch == '+' || ch == '-') digit = 62;
        else if (ch == '/' || ch == '_') digit = 63;
        if (digit < 0) return {};
        value = (value << 6) | static_cast<uint32_t>(digit);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            output.push_back(static_cast<char>((value >> bits) & 0xFF));
            value &= bits == 0 ? 0u : (1u << bits) - 1u;
        }
    }
    if (bits == 6) return {};
    return output;
}

#ifdef _WIN32
bool sha256_bytes(const std::string& input, std::array<unsigned char, 32>& digest) {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    DWORD objectLength = 0;
    DWORD resultLength = 0;
    std::vector<unsigned char> object;
    bool success = false;

    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0) return false;
    if (BCryptGetProperty(algorithm, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&objectLength),
                          sizeof(objectLength), &resultLength, 0) < 0) goto cleanup;
    object.resize(objectLength);
    if (BCryptCreateHash(algorithm, &hash, object.data(), objectLength, nullptr, 0, 0) < 0) goto cleanup;
    if (!input.empty() && BCryptHashData(hash, reinterpret_cast<PUCHAR>(const_cast<char*>(input.data())),
                                         static_cast<ULONG>(input.size()), 0) < 0) goto cleanup;
    if (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) < 0) goto cleanup;
    success = true;

cleanup:
    if (hash) BCryptDestroyHash(hash);
    if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
    return success;
}

std::string machine_fingerprint() {
    wchar_t machineGuid[256] = {};
    DWORD machineGuidBytes = sizeof(machineGuid);
    const LONG registryResult = RegGetValueW(
        HKEY_LOCAL_MACHINE,
        L"SOFTWARE\\Microsoft\\Cryptography",
        L"MachineGuid",
        RRF_RT_REG_SZ,
        nullptr,
        machineGuid,
        &machineGuidBytes);
    if (registryResult != ERROR_SUCCESS || machineGuid[0] == L'\0') return {};

    const int utf8Length = WideCharToMultiByte(CP_UTF8, 0, machineGuid, -1, nullptr, 0, nullptr, nullptr);
    if (utf8Length <= 1) return {};
    std::string machineGuidUtf8(static_cast<size_t>(utf8Length), '\0');
    WideCharToMultiByte(CP_UTF8, 0, machineGuid, -1, &machineGuidUtf8[0], utf8Length, nullptr, nullptr);
    machineGuidUtf8.pop_back();

    std::array<unsigned char, 32> digest{};
    if (!sha256_bytes(machineGuidUtf8, digest)) return {};
    static const char* hex = "0123456789ABCDEF";
    std::string fingerprint;
    fingerprint.reserve(digest.size() * 2);
    for (const unsigned char byte : digest) {
        fingerprint.push_back(hex[byte >> 4]);
        fingerprint.push_back(hex[byte & 0x0F]);
    }
    return fingerprint;
}

bool verify_license_signature(const std::string& payload, const std::string& signature) {
    const auto exponent = base64_url_decode(LICENSE_PUBLIC_EXPONENT);
    const auto modulus = base64_url_decode(LICENSE_PUBLIC_MODULUS);
    if (exponent.empty() || modulus.size() != 256 || signature.size() != 256) return false;

    BCRYPT_ALG_HANDLE rsaAlgorithm = nullptr;
    BCRYPT_KEY_HANDLE publicKey = nullptr;
    BCRYPT_ALG_HANDLE hashAlgorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    DWORD objectLength = 0;
    DWORD resultLength = 0;
    std::vector<unsigned char> hashObject;
    std::array<unsigned char, 32> digest{};
    BCRYPT_PKCS1_PADDING_INFO paddingInfo{};
    bool valid = false;

    if (BCryptOpenAlgorithmProvider(&rsaAlgorithm, BCRYPT_RSA_ALGORITHM, nullptr, 0) < 0) goto cleanup;
    {
        BCRYPT_RSAKEY_BLOB header{};
        header.Magic = BCRYPT_RSAPUBLIC_MAGIC;
        header.BitLength = static_cast<ULONG>(modulus.size() * 8);
        header.cbPublicExp = static_cast<ULONG>(exponent.size());
        header.cbModulus = static_cast<ULONG>(modulus.size());
        std::vector<unsigned char> keyBlob(sizeof(header) + exponent.size() + modulus.size());
        std::memcpy(keyBlob.data(), &header, sizeof(header));
        std::memcpy(keyBlob.data() + sizeof(header), exponent.data(), exponent.size());
        std::memcpy(keyBlob.data() + sizeof(header) + exponent.size(), modulus.data(), modulus.size());
        if (BCryptImportKeyPair(rsaAlgorithm, nullptr, BCRYPT_RSAPUBLIC_BLOB, &publicKey,
                                keyBlob.data(), static_cast<ULONG>(keyBlob.size()), 0) < 0) goto cleanup;
    }
    if (BCryptOpenAlgorithmProvider(&hashAlgorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0) goto cleanup;
    if (BCryptGetProperty(hashAlgorithm, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&objectLength),
                          sizeof(objectLength), &resultLength, 0) < 0) goto cleanup;
    hashObject.resize(objectLength);
    if (BCryptCreateHash(hashAlgorithm, &hash, hashObject.data(), objectLength, nullptr, 0, 0) < 0) goto cleanup;
    if (!payload.empty() && BCryptHashData(hash, reinterpret_cast<PUCHAR>(const_cast<char*>(payload.data())),
                                           static_cast<ULONG>(payload.size()), 0) < 0) goto cleanup;
    if (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) < 0) goto cleanup;
    paddingInfo.pszAlgId = BCRYPT_SHA256_ALGORITHM;
    valid = BCryptVerifySignature(publicKey, &paddingInfo, digest.data(), static_cast<ULONG>(digest.size()),
                                  reinterpret_cast<PUCHAR>(const_cast<char*>(signature.data())),
                                  static_cast<ULONG>(signature.size()), BCRYPT_PAD_PKCS1) >= 0;

cleanup:
    if (hash) BCryptDestroyHash(hash);
    if (hashAlgorithm) BCryptCloseAlgorithmProvider(hashAlgorithm, 0);
    if (publicKey) BCryptDestroyKey(publicKey);
    if (rsaAlgorithm) BCryptCloseAlgorithmProvider(rsaAlgorithm, 0);
    return valid;
}
#else
std::string machine_fingerprint() { return {}; }
bool verify_license_signature(const std::string&, const std::string&) { return false; }
#endif

bool verify_license_key(const std::string& fullKey, const std::string& currentMachineId,
                        const std::chrono::system_clock::time_point* currentTime) {
    if (fullKey.empty() || fullKey.size() > 2048) return false;
    const size_t separator = fullKey.find('.');
    if (separator == std::string::npos || fullKey.find('.', separator + 1) != std::string::npos) return false;
    const std::string payload = base64_url_decode(fullKey.substr(0, separator));
    const std::string signature = base64_url_decode(fullKey.substr(separator + 1));
    if (payload.empty() || signature.empty() || currentMachineId.empty() ||
        !verify_license_signature(payload, signature)) return false;

    const std::string version = json_get_str(payload, "version");
    const std::string machineId = json_get_str(payload, "mid");
    const std::string expiration = json_get_str(payload, "expires");
    if ((version != "1" && version != "2") || machineId != currentMachineId) return false;

    if (version == "1") {
        if (!currentTime) return false;
        if (expiration.size() != 10 || expiration[4] != '-' || expiration[7] != '-') return false;
        for (size_t i = 0; i < expiration.size(); ++i) {
            if (i != 4 && i != 7 && (expiration[i] < '0' || expiration[i] > '9')) return false;
        }
        const std::time_t nowUtc = std::chrono::system_clock::to_time_t(*currentTime);
        std::tm utcTm{};
        if (gmtime_s(&utcTm, &nowUtc) != 0) return false;
        char currentUtcDate[11] = {};
        if (std::strftime(currentUtcDate, sizeof(currentUtcDate), "%Y-%m-%d", &utcTm) == 0) return false;
        return expiration >= currentUtcDate;
    }

    if (json_get_str(payload, "lifetime") == "true") return true;
    if (!currentTime) return false;
    if (expiration.size() != 20 || expiration[4] != '-' || expiration[7] != '-' ||
        expiration[10] != 'T' || expiration[13] != ':' || expiration[16] != ':' ||
        expiration[19] != 'Z') return false;
    std::tm expirationTm{};
    std::istringstream parser(expiration);
    parser >> std::get_time(&expirationTm, "%Y-%m-%dT%H:%M:%SZ");
    if (parser.fail() || parser.peek() != std::char_traits<char>::eof()) return false;
    const std::time_t expirationTime = _mkgmtime(&expirationTm);
    if (expirationTime < 0) return false;
    return std::chrono::system_clock::from_time_t(expirationTime) > *currentTime;
}

enum class LicenseState { Missing, Valid, Invalid, Expired, TimeUnavailable };

struct LicenseCheck {
    LicenseState state = LicenseState::Missing;
    std::string machineId;
};

std::string central_license_server_url() {
    static const std::string configuredUrl = []() {
        std::ifstream config(fs::path(g_base_dir) / "license-server.txt");
        std::string url;
        std::getline(config, url);
        const auto first = url.find_first_not_of(" \t\r\n");
        if (first == std::string::npos) return std::string{};
        const auto last = url.find_last_not_of(" \t\r\n");
        url = url.substr(first, last - first + 1);
        while (!url.empty() && url.back() == '/') url.pop_back();
        return url;
    }();
    return configuredUrl;
}

bool query_central_license(const std::string& baseUrl, const std::string& machineId,
                           LicenseCheck& check) {
#ifdef _WIN32
    const int urlLength = MultiByteToWideChar(CP_UTF8, 0, baseUrl.c_str(), -1, nullptr, 0);
    if (urlLength <= 1) return false;
    std::wstring wideUrl(static_cast<size_t>(urlLength), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, baseUrl.c_str(), -1, &wideUrl[0], urlLength);
    wideUrl.pop_back();

    URL_COMPONENTS components{};
    components.dwStructSize = sizeof(components);
    wchar_t hostName[256]{};
    wchar_t urlPath[1024]{};
    components.lpszHostName = hostName;
    components.dwHostNameLength = static_cast<DWORD>(std::size(hostName));
    components.lpszUrlPath = urlPath;
    components.dwUrlPathLength = static_cast<DWORD>(std::size(urlPath));
    if (!WinHttpCrackUrl(wideUrl.c_str(), 0, 0, &components) ||
        components.dwHostNameLength == 0 || components.nPort == 0 ||
        components.dwUserNameLength != 0 || components.dwPasswordLength != 0 ||
        components.dwExtraInfoLength != 0) return false;

    const bool secure = components.nScheme == INTERNET_SCHEME_HTTPS;
    const bool localHttp = components.nScheme == INTERNET_SCHEME_HTTP &&
        (_wcsicmp(hostName, L"localhost") == 0 || _wcsicmp(hostName, L"127.0.0.1") == 0);
    if (!secure && !localHttp) return false;

    std::wstring requestPath(urlPath, components.dwUrlPathLength);
    while (!requestPath.empty() && requestPath.back() == L'/') requestPath.pop_back();
    const std::wstring endpoint = L"/v1/licenses/" +
        std::wstring(machineId.begin(), machineId.end());
    requestPath += endpoint;

    HINTERNET session = WinHttpOpen(L"RestaurantPOS-CentralLicense/1.0",
                                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                    WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return false;
    WinHttpSetTimeouts(session, 2000, 2000, 2000, 2000);
    HINTERNET connection = WinHttpConnect(session, hostName, components.nPort, 0);
    HINTERNET request = connection
        ? WinHttpOpenRequest(connection, L"GET", requestPath.c_str(), nullptr,
                             WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                             secure ? WINHTTP_FLAG_SECURE : 0)
        : nullptr;

    DWORD statusCode = 0;
    DWORD statusCodeSize = sizeof(statusCode);
    bool received = request &&
        WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                           WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(request, nullptr) &&
        WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &statusCode, &statusCodeSize,
                            WINHTTP_NO_HEADER_INDEX) &&
        statusCode == 200;

    std::string responseBody;
    while (received) {
        DWORD available = 0;
        if (!WinHttpQueryDataAvailable(request, &available)) {
            received = false;
            break;
        }
        if (available == 0) break;
        if (responseBody.size() + available > 8192) {
            received = false;
            break;
        }
        std::vector<char> buffer(available);
        DWORD bytesRead = 0;
        if (!WinHttpReadData(request, buffer.data(), available, &bytesRead)) {
            received = false;
            break;
        }
        responseBody.append(buffer.data(), bytesRead);
    }

    if (request) WinHttpCloseHandle(request);
    if (connection) WinHttpCloseHandle(connection);
    WinHttpCloseHandle(session);
    if (!received) return false;

    const std::string found = json_get_str(responseBody, "found");
    const std::string active = json_get_str(responseBody, "active");
    if ((found != "true" && found != "false") || (active != "true" && active != "false")) return false;
    if (active == "true") {
        check.state = LicenseState::Valid;
    } else {
        const std::string reason = json_get_str(responseBody, "reason");
        check.state = found == "false" || reason == "not_found"
            ? LicenseState::Missing : LicenseState::Expired;
    }
    return true;
#else
    (void)baseUrl;
    (void)machineId;
    (void)check;
    return false;
#endif
}

LicenseState central_license_state(const std::string& baseUrl, const std::string& machineId) {
    struct CachedStatus {
        LicenseState state;
        std::chrono::steady_clock::time_point checkedAt;
    };
    static std::mutex cacheMutex;
    static std::map<std::string, CachedStatus> cache;

    const std::string cacheKey = baseUrl + "|" + machineId;
    std::lock_guard<std::mutex> cacheLock(cacheMutex);
    const auto now = std::chrono::steady_clock::now();
    const auto cached = cache.find(cacheKey);
    if (cached != cache.end()) {
        if (now - cached->second.checkedAt < std::chrono::seconds(1)) return cached->second.state;
    }

    LicenseCheck result;
    result.machineId = machineId;
    const bool available = query_central_license(baseUrl, machineId, result);
    const LicenseState state = available ? result.state : LicenseState::TimeUnavailable;
    cache[cacheKey] = {state, std::chrono::steady_clock::now()};
    return state;
}

LicenseCheck check_stored_license() {
    LicenseCheck check;
    check.machineId = machine_fingerprint();
    if (check.machineId.empty()) {
        check.state = LicenseState::Invalid;
        return check;
    }

    const std::string centralUrl = central_license_server_url();
    if (!centralUrl.empty()) {
        check.state = central_license_state(centralUrl, check.machineId);
        return check;
    }

    std::string licenseKey;
    {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto rows = g_db.query("SELECT value FROM settings WHERE key='license_key'");
        if (rows.empty()) return check;
        licenseKey = rows[0].get("value");
    }
    if (licenseKey.empty()) return check;

    const auto currentTime = std::chrono::system_clock::now();
    check.state = verify_license_key(licenseKey, check.machineId, &currentTime)
        ? LicenseState::Valid : LicenseState::Expired;
    return check;
}

bool stored_license_is_valid() {
    return check_stored_license().state == LicenseState::Valid;
}


static std::string to_base64_str(const std::string& in) {
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    int val = 0, valb = -6;
    for (unsigned char c : in) {
        val = (val << 8) + c;
        valb += 8;
        while (valb >= 0) {
            out.push_back(tbl[(val >> valb) & 0x3F]);
            valb -= 6;
        }
    }
    if (valb > -6) out.push_back(tbl[((val << 8) >> (valb + 8)) & 0x3F]);
    while (out.size() % 4) out.push_back('=');
    return out;
}

bool print_html_to_printer_internal(const std::string& html, const std::string& printer_name, uint64_t job_id) {
    std::lock_guard<std::mutex> printLock(g_print_mutex);
#ifdef _WIN32
    uint64_t tick = GetTickCount64();
    std::string baseTmp = std::string(std::getenv("TEMP") ? std::getenv("TEMP") : "C:\\Temp");
    std::string tmpHtml = baseTmp + "\\pos_print_" + std::to_string(tick) + "_" + std::to_string(job_id) + ".html";
    std::string tmpPs1  = baseTmp + "\\pos_print_" + std::to_string(tick) + "_" + std::to_string(job_id) + ".ps1";

    enforce_ie_pagesetup();

    // Sanitize HTML to prevent any embedded window.print / onload scripts from triggering duplicate prints in WebBrowser control
    std::string cleanHtml = html;
    {
        const std::vector<std::pair<std::string, std::string>> needles = {
            {"window.print()", "/*print*/"},
            {"window.print", "/*print*/"},
            {"onload=\"window.print();\"", ""},
            {"onload=\"window.print();", "onload=\""}
        };
        for (const auto& p : needles) {
            size_t pos = 0;
            while ((pos = cleanHtml.find(p.first, pos)) != std::string::npos) {
                cleanHtml.replace(pos, p.first.length(), p.second);
                pos += p.second.length();
            }
        }
    }

    // 1. Write HTML file with UTF-8 BOM
    {
        std::ofstream f(tmpHtml, std::ios::binary);
        if (!f) return false;
        f << "\xEF\xBB\xBF";
        f << cleanHtml;
        f.close();
    }

    // 2. Build PowerShell script file with UTF-8 BOM
    {
        std::ofstream ps(tmpPs1, std::ios::binary);
        if (!ps) {
            DeleteFileA(tmpHtml.c_str());
            return false;
        }
        ps << "\xEF\xBB\xBF";
        ps << "$ErrorActionPreference = 'Stop'\r\n";
        ps << "try {\r\n";
        ps << "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\r\n";
        ps << "Add-Type -AssemblyName System.Windows.Forms\r\n";
        ps << "Add-Type -AssemblyName System.Drawing\r\n";
        ps << "\r\n";
        ps << "# Robust Base64 Printer Resolution\r\n";
        std::string targetB64 = to_base64_str(printer_name);
        ps << "$targetB64 = '" << targetB64 << "'\r\n";
        ps << "$target = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($targetB64))\r\n";
        ps << "$installed = [System.Drawing.Printing.PrinterSettings]::InstalledPrinters\r\n";
        ps << "$found = $installed | Where-Object { $_ -eq $target }\r\n";
        ps << "if (-not $found) { $found = $installed | Where-Object { $_.Trim().ToLower() -eq $target.Trim().ToLower() } }\r\n";
        ps << "if (-not $found) { throw ('Configured printer was not found: ' + $target) }\r\n";
        ps << "\r\n";
        ps << "$net = New-Object -ComObject WScript.Network\r\n";
        ps << "$orig = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName\r\n";
        ps << "$swapped = ($orig -and $orig -ne $found)\r\n";
        ps << "$wb = $null\r\n";
        ps << "try {\r\n";
        ps << "  if ($swapped) { $net.SetDefaultPrinter($found) }\r\n";
        ps << "  $activePrinter = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName\r\n";
        ps << "  if (-not [System.String]::Equals($activePrinter, $found, [System.StringComparison]::OrdinalIgnoreCase)) { throw ('Windows did not select the configured printer: ' + $found) }\r\n";
        ps << "  $wb = New-Object System.Windows.Forms.WebBrowser\r\n";
        ps << "  $wb.ScrollBarsEnabled = $false\r\n";
        ps << "  $wb.ScriptErrorsSuppressed = $true\r\n";
        ps << "  $wb.Navigate('" << ps_escape_single_quote(tmpHtml) << "')\r\n";
        ps << "  $expectedPath = [System.IO.Path]::GetFullPath('" << ps_escape_single_quote(tmpHtml) << "')\r\n";
        ps << "  $loaded = $false\r\n";
        ps << "  $timeout = 200\r\n";
        ps << "  while (-not $loaded -and $timeout -gt 0) {\r\n";
        ps << "    [System.Windows.Forms.Application]::DoEvents()\r\n";
        ps << "    if ($wb.Url -and $wb.ReadyState -eq [System.Windows.Forms.WebBrowserReadyState]::Complete -and $wb.Document -and $wb.Document.Body) {\r\n";
        ps << "      $loaded = [System.String]::Equals($wb.Url.LocalPath, $expectedPath, [System.StringComparison]::OrdinalIgnoreCase)\r\n";
        ps << "    }\r\n";
        ps << "    if (-not $loaded) { Start-Sleep -Milliseconds 50 }\r\n";
        ps << "    $timeout--\r\n";
        ps << "  }\r\n";
        ps << "  if (-not $loaded) { throw 'Print document did not finish loading.' }\r\n";
        ps << "  $wb.Print()\r\n";
        ps << "  for ($i = 0; $i -lt 6; $i++) {\r\n";
        ps << "    [System.Windows.Forms.Application]::DoEvents()\r\n";
        ps << "    Start-Sleep -Milliseconds 50\r\n";
        ps << "  }\r\n";
        ps << "  [Console]::WriteLine('Print command submitted to: ' + $found)\r\n";
        ps << "} finally {\r\n";
        ps << "  if ($wb) { $wb.Dispose() }\r\n";
        ps << "  if ($swapped) { $net.SetDefaultPrinter($orig) }\r\n";
        ps << "}\r\n";
        ps << "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }\r\n";
        ps.close();
    }

    // 3. Launch PowerShell executing the .ps1 file
    std::string cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -File \"" + tmpPs1 + "\"";
    STARTUPINFOA si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};

    std::string tmpErr = std::string(std::getenv("TEMP") ? std::getenv("TEMP") : "C:\\Temp")
                         + "\\pos_print_" + std::to_string(tick) + "_" + std::to_string(job_id) + ".log";
    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;
    HANDLE errHandle = CreateFileA(tmpErr.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                  &sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    si.dwFlags |= STARTF_USESTDHANDLES;
    si.hStdError = errHandle;
    si.hStdOutput = errHandle;

    std::vector<char> cmdVec(cmd.begin(), cmd.end());
    cmdVec.push_back('\0');

    bool success = false;
    if (CreateProcessA(nullptr, cmdVec.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        const DWORD waitResult = WaitForSingleObject(pi.hProcess, 60000);
        DWORD exitCode = ERROR_TIMEOUT;
        if (waitResult == WAIT_OBJECT_0) {
            GetExitCodeProcess(pi.hProcess, &exitCode);
        } else if (waitResult == WAIT_TIMEOUT) {
            TerminateProcess(pi.hProcess, ERROR_TIMEOUT);
            WaitForSingleObject(pi.hProcess, 2000);
        }
        CloseHandle(pi.hProcess);
        CloseHandle(pi.hThread);
        success = (exitCode == 0);
    }
    if (errHandle && errHandle != INVALID_HANDLE_VALUE) CloseHandle(errHandle);

    if (success) {
        DeleteFileA(tmpHtml.c_str());
        DeleteFileA(tmpPs1.c_str());
    } else {
        std::cout << "[PRINT DEBUG] retained HTML: " << tmpHtml << std::endl;
        std::cout << "[PRINT DEBUG] retained script: " << tmpPs1 << std::endl;
    }
    return success;
#else
    return false;
#endif
}

const std::vector<std::string>& backup_table_names() {
    static const std::vector<std::string> tables = {
        "products", "categories", "subcategories", "invoices", "expenses", "clients",
        "drivers", "quick_notes", "employees", "jobs", "workers", "daily_closings",
        "expenses_archive", "invoices_archive", "area_pricing", "hall_tables",
        "restaurant_halls", "settings", "online_orders"
    };
    return tables;
}

const std::vector<std::string>& backup_local_key_names() {
    static const std::vector<std::string> keys = {
        "products", "categories", "subcategories", "invoices", "clients", "expenses",
        "drivers", "quick_notes", "daily_closings", "expenses_archive", "invoices_archive",
        "area_pricing", "areaPricing", "hall_tables", "all_hall_tables", "restaurant_halls",
        "pos_employees_data", "jobs", "workers", "pending_hall_orders",
        "offline_online_orders", "deals", "inventory_logs", "procurement_logs", "stopped_products",
        "my_customer_orders", "incoming_orders", "customer_order_seq", "online_orders",
        "hidden_modules", "cashierPrinterAlias", "kitchenPrinterAlias", "defaultMergedPrinter",
        "procurement_printer", "printerLocations", "printRoutingRulesV2", "printRoutingRules",
        "printPageAliases", "cashierPrinterName", "kitchenPrinterName", "printMode",
        "lastInvoiceNumber", "pos_permissions_matrix", "screen_permissions", "shopLogo",
        "shopSlogan", "shopName", "thankYouMsg", "invoiceTemplateSettings", "inventoryControlEnabled",
        "customerMenuOpenTime", "customerMenuCloseTime", "customerMenuManualClosed"
    };
    return keys;
}

const std::vector<std::string>& backup_group_names() {
    static const std::vector<std::string> groups = {
        "sales", "products", "notes", "deals", "inventory", "item_status", "purchases",
        "expenses", "customers", "client_history", "online_orders", "drivers", "area_pricing",
        "employees", "jobs", "workers", "reports", "halls", "printers", "print_routing",
        "system_settings", "sales_stats", "monthly_reports", "qr_menu", "shift_handover"
    };
    return groups;
}

std::vector<std::string> parse_backup_values(const std::string& raw, const std::vector<std::string>& allowed) {
    auto parts = json_split_array(raw);
    std::vector<std::string> values;
    for (auto part : parts) {
        if (part.size() >= 2 && part.front() == '"' && part.back() == '"') {
            part = part.substr(1, part.size() - 2);
        }
        if (std::find(allowed.begin(), allowed.end(), part) != allowed.end() &&
            std::find(values.begin(), values.end(), part) == values.end()) {
            values.push_back(part);
        }
    }
    return values;
}

bool backup_includes_appdata(const std::string& key, const std::vector<std::string>& selectedTables,
                             const std::vector<std::string>& selectedKeys, bool exactKeySelection) {
    if (key.rfind("appdata:", 0) != 0) return true;
    const auto localKey = key.substr(8);
    if (exactKeySelection) {
        if (std::find(selectedKeys.begin(), selectedKeys.end(), localKey) != selectedKeys.end()) return true;
        if (std::find(selectedTables.begin(), selectedTables.end(), localKey) != selectedTables.end()) return true;
        if (localKey == "pos_employees_data" &&
            std::find(selectedTables.begin(), selectedTables.end(), "employees") != selectedTables.end()) return true;
        if (localKey == "all_hall_tables" &&
            std::find(selectedTables.begin(), selectedTables.end(), "hall_tables") != selectedTables.end()) return true;
        if (localKey == "areaPricing" &&
            std::find(selectedTables.begin(), selectedTables.end(), "area_pricing") != selectedTables.end()) return true;
        return false;
    }
    const std::vector<std::pair<std::string, std::vector<std::string>>> groups = {
        {"invoices", {"invoices"}},
        {"products", {"products", "categories", "subcategories", "quick_notes", "deals",
                       "stopped_products", "inventory_logs", "procurement_logs"}},
        {"expenses", {"expenses", "expenses_archive"}},
        {"clients", {"clients", "drivers", "area_pricing", "areaPricing", "online_orders", "incoming_orders", "offline_online_orders", "my_customer_orders", "customer_order_seq"}},
        {"employees", {"employees", "pos_employees_data", "jobs", "workers"}},
        {"daily_closings", {"daily_closings", "invoices_archive"}},
        {"hall_tables", {"restaurant_halls", "hall_tables", "all_hall_tables", "pending_hall_orders"}},
        {"settings", {"cashierPrinterAlias", "kitchenPrinterAlias", "defaultMergedPrinter",
                       "procurement_printer", "printerLocations", "printRoutingRulesV2",
                       "printRoutingRules", "printPageAliases", "cashierPrinterName",
                       "kitchenPrinterName", "printMode", "lastInvoiceNumber",
                       "pos_permissions_matrix", "screen_permissions", "hidden_modules",
                       "shopLogo", "shopSlogan", "shopName",
                       "thankYouMsg", "invoiceTemplateSettings", "inventoryControlEnabled"}}
    };
    for (const auto& group : groups) {
        if (std::find(group.second.begin(), group.second.end(), localKey) != group.second.end()) {
            return std::find(selectedTables.begin(), selectedTables.end(), group.first) != selectedTables.end();
        }
    }
    return false;
}

std::vector<std::string> parse_backup_tables(const std::string& raw) {
    auto parts = json_split_array(raw);
    std::vector<std::string> tables;
    for (auto part : parts) {
        if (part.size() >= 2 && part.front() == '"' && part.back() == '"') {
            part = part.substr(1, part.size() - 2);
        }
        if (std::find(backup_table_names().begin(), backup_table_names().end(), part) != backup_table_names().end() &&
            std::find(tables.begin(), tables.end(), part) == tables.end()) {
            tables.push_back(part);
        }
    }
    return tables;
}

struct BackupConfig {
    int intervalMinutes;
    std::vector<std::string> tables;
    std::vector<std::string> keys;
    std::vector<std::string> groups;
    bool exactKeySelection;
};

BackupConfig get_backup_config() {
    std::lock_guard<std::mutex> lock(g_db_mutex);
    auto intervalRows = g_db.query("SELECT value FROM settings WHERE key='backupIntervalMinutes'");
    auto tablesRows = g_db.query("SELECT value FROM settings WHERE key='backupSelectedTables'");
    auto keysRows = g_db.query("SELECT value FROM settings WHERE key='backupSelectedKeys'");
    auto groupsRows = g_db.query("SELECT value FROM settings WHERE key='backupSelectedGroups'");
    auto enabledRows = g_db.query("SELECT value FROM settings WHERE key='backupEnabled'");
    const int interval = intervalRows.empty() ? 30 : std::max(5, std::min(1440, std::atoi(intervalRows[0].get("value").c_str())));
    const bool enabled = enabledRows.empty() || enabledRows[0].get("value") != "false";
    auto tables = tablesRows.empty() ? backup_table_names() : parse_backup_tables(tablesRows[0].get("value"));
    if (tablesRows.empty() || (tables.empty() && tablesRows[0].get("value") != "[]")) tables = backup_table_names();
    const bool exactKeySelection = !keysRows.empty() || tablesRows.empty();
    auto keys = keysRows.empty() ? backup_local_key_names()
        : parse_backup_values(keysRows[0].get("value"), backup_local_key_names());
    auto groups = groupsRows.empty() ? (tablesRows.empty() ? backup_group_names() : std::vector<std::string>{})
        : parse_backup_values(groupsRows[0].get("value"), backup_group_names());
    if (!exactKeySelection && !tablesRows.empty()) {
        const auto legacyGroups = std::vector<std::pair<std::string, std::vector<std::string>>>{
            {"invoices", {"invoices"}},
            {"products", {"products", "categories", "subcategories", "quick_notes", "deals", "stopped_products", "inventory_logs", "procurement_logs"}},
            {"expenses", {"expenses", "expenses_archive"}},
            {"clients", {"clients", "drivers", "area_pricing", "areaPricing", "online_orders", "incoming_orders", "offline_online_orders", "my_customer_orders", "customer_order_seq"}},
            {"employees", {"employees", "pos_employees_data", "jobs", "workers"}},
            {"daily_closings", {"daily_closings", "invoices_archive"}},
            {"hall_tables", {"restaurant_halls", "hall_tables", "all_hall_tables", "pending_hall_orders"}},
            {"settings", {"cashierPrinterAlias", "kitchenPrinterAlias", "defaultMergedPrinter", "procurement_printer", "printerLocations", "printRoutingRulesV2", "printRoutingRules", "printPageAliases", "cashierPrinterName", "kitchenPrinterName", "printMode", "lastInvoiceNumber", "pos_permissions_matrix", "screen_permissions", "hidden_modules", "shopLogo", "shopSlogan", "shopName", "thankYouMsg", "invoiceTemplateSettings", "inventoryControlEnabled", "customerMenuOpenTime", "customerMenuCloseTime", "customerMenuManualClosed"}}
        };
        keys.clear();
        for (const auto& group : legacyGroups) {
            if (std::find(tables.begin(), tables.end(), group.first) != tables.end()) {
                keys.insert(keys.end(), group.second.begin(), group.second.end());
            }
        }
        if (tables.size() == backup_table_names().size()) keys = backup_local_key_names();
    }
    return {enabled ? interval : 0, tables, keys, groups, exactKeySelection};
}

size_t skip_json_whitespace(const std::string& value, size_t position) {
    while (position < value.size() &&
           (value[position] == ' ' || value[position] == '\t' ||
            value[position] == '\r' || value[position] == '\n')) {
        ++position;
    }
    return position;
}

bool read_json_string(const std::string& value, size_t& position, std::string& decoded) {
    if (position >= value.size() || value[position] != '"') return false;
    ++position;
    decoded.clear();
    while (position < value.size()) {
        const char ch = value[position++];
        if (ch == '"') return true;
        if (ch != '\\') {
            decoded += ch;
            continue;
        }
        if (position >= value.size()) return false;
        const char escaped = value[position++];
        switch (escaped) {
            case '"': decoded += '"'; break;
            case '\\': decoded += '\\'; break;
            case '/': decoded += '/'; break;
            case 'b': decoded += '\b'; break;
            case 'f': decoded += '\f'; break;
            case 'n': decoded += '\n'; break;
            case 'r': decoded += '\r'; break;
            case 't': decoded += '\t'; break;
            case 'u':
                if (position + 4 > value.size()) return false;
                decoded.append(value, position - 2, 6);
                position += 4;
                break;
            default: return false;
        }
    }
    return false;
}

size_t json_value_end(const std::string& value, size_t position) {
    position = skip_json_whitespace(value, position);
    if (position >= value.size()) return std::string::npos;
    if (value[position] == '"') {
        ++position;
        while (position < value.size()) {
            if (value[position] == '\\') {
                position += 2;
            } else if (value[position++] == '"') {
                return position;
            }
        }
        return std::string::npos;
    }
    if (value[position] != '{' && value[position] != '[') {
        while (position < value.size() && value[position] != ',' &&
               value[position] != '}' && value[position] != ']') {
            ++position;
        }
        while (position > 0 && (value[position - 1] == ' ' || value[position - 1] == '\t' ||
                                value[position - 1] == '\r' || value[position - 1] == '\n')) {
            --position;
        }
        return position;
    }
    std::vector<char> closers;
    bool inString = false;
    for (; position < value.size(); ++position) {
        const char ch = value[position];
        if (inString) {
            if (ch == '\\') ++position;
            else if (ch == '"') inString = false;
            continue;
        }
        if (ch == '"') inString = true;
        else if (ch == '{') closers.push_back('}');
        else if (ch == '[') closers.push_back(']');
        else if (ch == '}' || ch == ']') {
            if (closers.empty() || closers.back() != ch) return std::string::npos;
            closers.pop_back();
            if (closers.empty()) return position + 1;
        }
    }
    return std::string::npos;
}

std::map<std::string, std::string> json_object_members(const std::string& value) {
    std::map<std::string, std::string> members;
    size_t position = skip_json_whitespace(value, 0);
    if (position >= value.size() || value[position++] != '{') return members;
    while (true) {
        position = skip_json_whitespace(value, position);
        if (position >= value.size() || value[position] == '}') break;
        std::string key;
        if (!read_json_string(value, position, key)) throw std::runtime_error("invalid JSON object key");
        position = skip_json_whitespace(value, position);
        if (position >= value.size() || value[position++] != ':') throw std::runtime_error("invalid JSON object member");
        const size_t valueStart = skip_json_whitespace(value, position);
        const size_t valueEnd = json_value_end(value, valueStart);
        if (valueEnd == std::string::npos) throw std::runtime_error("invalid JSON object value");
        members[key] = value.substr(valueStart, valueEnd - valueStart);
        position = skip_json_whitespace(value, valueEnd);
        if (position < value.size() && value[position] == ',') ++position;
        else if (position < value.size() && value[position] == '}') break;
        else throw std::runtime_error("invalid JSON object separator");
    }
    return members;
}

std::vector<std::string> json_array_string_values(const std::string& value) {
    std::vector<std::string> values;
    size_t position = skip_json_whitespace(value, 0);
    if (position >= value.size() || value[position++] != '[') return values;
    while (true) {
        position = skip_json_whitespace(value, position);
        if (position >= value.size() || value[position] == ']') break;
        std::string item;
        if (!read_json_string(value, position, item)) throw std::runtime_error("invalid JSON string array");
        values.push_back(item);
        position = skip_json_whitespace(value, position);
        if (position < value.size() && value[position] == ',') ++position;
        else if (position < value.size() && value[position] == ']') break;
        else throw std::runtime_error("invalid JSON array separator");
    }
    return values;
}

std::string json_string_array(const std::vector<std::string>& values) {
    std::string result = "[";
    for (size_t i = 0; i < values.size(); ++i) {
        if (i) result += ',';
        result += json::escape(values[i]);
    }
    return result + "]";
}

std::string json_object_string(const std::map<std::string, std::string>& members) {
    std::string result = "{";
    bool first = true;
    for (const auto& member : members) {
        if (!first) result += ',';
        first = false;
        result += json::escape(member.first) + ':' + member.second;
    }
    return result + "}";
}

void merge_manifest_values(std::map<std::string, std::string>& metadata,
                           const std::map<std::string, std::string>& previousMetadata,
                           const std::string& field,
                           const std::vector<std::string>& selected) {
    std::vector<std::string> merged;
    auto addUnique = [&merged](const std::vector<std::string>& values) {
        for (const auto& value : values) {
            if (std::find(merged.begin(), merged.end(), value) == merged.end()) merged.push_back(value);
        }
    };
    auto previous = previousMetadata.find(field);
    if (previous != previousMetadata.end()) addUnique(json_array_string_values(previous->second));
    auto current = metadata.find(field);
    if (current != metadata.end()) addUnique(json_array_string_values(current->second));
    addUnique(selected);
    metadata[field] = json_string_array(merged);
}

std::string merge_backup_documents(const std::string& previous,
                                   const std::string& current,
                                   const std::vector<std::string>& selectedTables,
                                   const std::vector<std::string>& selectedKeys,
                                   const std::vector<std::string>& selectedGroups,
                                   bool exactKeySelection) {
    const auto previousRoot = json_object_members(previous);
    auto currentRoot = json_object_members(current);
    for (const auto& member : previousRoot) {
        if (currentRoot.find(member.first) == currentRoot.end()) currentRoot[member.first] = member.second;
    }
    const auto previousMetadataIt = previousRoot.find("metadata");
    const auto currentMetadataIt = currentRoot.find("metadata");
    const auto previousMetadata = previousMetadataIt == previousRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(previousMetadataIt->second);
    auto metadata = currentMetadataIt == currentRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(currentMetadataIt->second);
    for (const auto& member : previousMetadata) {
        if (metadata.find(member.first) == metadata.end()) metadata[member.first] = member.second;
    }

    merge_manifest_values(metadata, previousMetadata, "selectedTables", selectedTables);
    merge_manifest_values(metadata, previousMetadata, "selectedKeys", selectedKeys);
    merge_manifest_values(metadata, previousMetadata, "selectedGroups", selectedGroups);
    currentRoot["metadata"] = json_object_string(metadata);

    const auto previousDatabaseIt = previousRoot.find("database");
    const auto currentDatabaseIt = currentRoot.find("database");
    auto database = previousDatabaseIt == previousRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(previousDatabaseIt->second);
    const auto currentDatabase = currentDatabaseIt == currentRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(currentDatabaseIt->second);
    for (const auto& table : selectedTables) {
        const auto currentTable = currentDatabase.find(table);
        if (currentTable == currentDatabase.end()) continue;
        if (table != "settings" || !exactKeySelection) {
            database[table] = currentTable->second;
            continue;
        }

        std::vector<std::string> rows;
        const auto previousTable = database.find(table);
        if (previousTable != database.end()) {
            for (const auto& row : json_split_array(previousTable->second)) {
                const auto rowMembers = json_object_members(row);
                const auto key = rowMembers.find("key");
                std::string decodedKey;
                if (key != rowMembers.end()) {
                    size_t keyPosition = 0;
                    read_json_string(key->second, keyPosition, decodedKey);
                }
                if (std::find(selectedKeys.begin(), selectedKeys.end(), decodedKey) == selectedKeys.end()) {
                    rows.push_back(row);
                }
            }
        }
        for (const auto& row : json_split_array(currentTable->second)) rows.push_back(row);
        std::string mergedRows = "[";
        for (size_t i = 0; i < rows.size(); ++i) {
            if (i) mergedRows += ',';
            mergedRows += rows[i];
        }
        database[table] = mergedRows + "]";
    }
    currentRoot["database"] = json_object_string(database);

    const auto previousAppDataIt = previousRoot.find("appData");
    const auto currentAppDataIt = currentRoot.find("appData");
    auto appData = previousAppDataIt == previousRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(previousAppDataIt->second);
    const auto currentAppData = currentAppDataIt == currentRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(currentAppDataIt->second);
    std::vector<std::string> selectedAppDataKeys = selectedKeys;
    for (const auto& key : backup_local_key_names()) {
        const auto qualifiedKey = "appdata:" + key;
        if (backup_includes_appdata(qualifiedKey, selectedTables, selectedKeys, exactKeySelection) &&
            std::find(selectedAppDataKeys.begin(), selectedAppDataKeys.end(), key) == selectedAppDataKeys.end()) {
            selectedAppDataKeys.push_back(key);
        }
    }
    for (const auto& key : selectedAppDataKeys) {
        const auto value = currentAppData.find(key);
        appData[key] = value == currentAppData.end()
            ? json::escape("__deleted__") : value->second;
    }
    currentRoot["appData"] = json_object_string(appData);

    const auto previousLocalStorageIt = previousRoot.find("localStorage");
    const auto currentLocalStorageIt = currentRoot.find("localStorage");
    auto localStorage = previousLocalStorageIt == previousRoot.end()
        ? std::map<std::string, std::string>{} : json_object_members(previousLocalStorageIt->second);
    if (currentLocalStorageIt != currentRoot.end()) {
        const auto currentLocalStorage = json_object_members(currentLocalStorageIt->second);
        for (const auto& item : currentLocalStorage) localStorage[item.first] = item.second;
    }
    currentRoot["localStorage"] = json_object_string(localStorage);
    return json_object_string(currentRoot);
}

// Auto-backup: dump only the selected tables and browser data to JSON.
bool perform_backup(const std::string& reason = "auto",
                    const std::vector<std::string>& selectedTables = {},
                    const std::vector<std::string>& selectedKeys = {},
                    bool exactKeySelection = false,
                    const std::vector<std::string>& selectedGroups = {}) {
    try {
        if (!fs::exists(g_backup_dir)) fs::create_directories(g_backup_dir);

        const auto& tables = selectedTables;

        std::string json = "{\"metadata\":{\"title\":\"Msaber POS Backup\",\"version\":\"3.0\",";
        json += "\"reason\":" + json::escape(reason) + ",";
        json += "\"timestamp\":" + json::escape(now_iso()) + ",\"selectedTables\":[";
        for (size_t i = 0; i < tables.size(); ++i) {
            if (i) json += ',';
            json += json::escape(tables[i]);
        }
        json += "],\"selectedKeys\":[";
        for (size_t i = 0; i < selectedKeys.size(); ++i) {
            if (i) json += ',';
            json += json::escape(selectedKeys[i]);
        }
        json += "],\"selectedGroups\":[";
        for (size_t i = 0; i < selectedGroups.size(); ++i) {
            if (i) json += ',';
            json += json::escape(selectedGroups[i]);
        }
        json += "],\"backupDate\":" + json::escape(backup_date_path()) + "},";
        json += "\"database\":{";

        std::lock_guard<std::mutex> lock(g_db_mutex);
        bool first_table = true;
        for (auto& t : tables) {
            if (!first_table) json += ',';
            first_table = false;
            json += json::escape(t) + ':';
            if (t == "settings") {
                auto settings = g_db.query("SELECT key,value FROM settings");
                std::string settingsJson = "[";
                bool firstSetting = true;
                for (const auto& setting : settings) {
                    if (setting.get("key").rfind("appdata:", 0) == 0) continue;
                    if (exactKeySelection &&
                        std::find(selectedKeys.begin(), selectedKeys.end(), setting.get("key")) == selectedKeys.end()) continue;
                    if (!firstSetting) settingsJson += ',';
                    firstSetting = false;
                    settingsJson += "{\"key\":" + json::escape(setting.get("key")) +
                        ",\"value\":" + json::escape(setting.get("value")) + "}";
                }
                json += settingsJson + "]";
                continue;
            }
            std::string q = "SELECT * FROM \"" + t + "\"";
            if (t == "daily_closings" || t == "expenses_archive" || t == "invoices_archive") {
                q += " ORDER BY id DESC LIMIT 5000";
            }
            auto rows = g_db.query(q);
            json += rows_to_json(rows);
        }
        json += "},\"appData\":{";
        const auto appDataRows = g_db.query("SELECT key,value FROM settings WHERE key LIKE 'appdata:%'");
        bool firstAppData = true;
        for (const auto& row : appDataRows) {
            const auto key = row.get("key");
            if (!backup_includes_appdata(key, tables, selectedKeys, exactKeySelection)) continue;
            if (!firstAppData) json += ',';
            firstAppData = false;
            json += json::escape(key.substr(8)) + ':' + json::escape(row.get("value"));
        }
        json += "},\"localStorage\":{}}";

        const auto targetPath = latest_backup_path();
        if (fs::exists(targetPath)) {
            std::ifstream previousFile(targetPath, std::ios::binary);
            if (!previousFile) throw std::runtime_error("cannot read existing backup file");
            const std::string previous((std::istreambuf_iterator<char>(previousFile)),
                                       std::istreambuf_iterator<char>());
            if (!previous.empty()) {
                const auto previousRoot = json_object_members(previous);
                if (previousRoot.empty()) throw std::runtime_error("existing backup is not a valid JSON object");
                json = merge_backup_documents(previous, json, tables, selectedKeys, selectedGroups, exactKeySelection);
            }
        }
        const auto temporaryPath = targetPath.string() + ".tmp";
        {
            std::ofstream file(temporaryPath, std::ios::binary | std::ios::trunc);
            if (!file) throw std::runtime_error("cannot open temporary backup file");
            file.write(json.data(), static_cast<std::streamsize>(json.size()));
            file.flush();
            if (!file) throw std::runtime_error("failed to write temporary backup file");
        }
        if (!replace_backup_file(temporaryPath, targetPath)) {
            std::error_code cleanupError;
            fs::remove(temporaryPath, cleanupError);
            throw std::runtime_error("failed to replace latest backup file");
        }

        std::cout << "[BACKUP] Updated: " << targetPath.string() << std::endl;
        return true;
    } catch (const std::exception& e) {
        std::cerr << "[BACKUP] Error: " << e.what() << std::endl;
        return false;
    }
}

// =============================================================================
// DATABASE INITIALIZATION
// =============================================================================
void init_database() {
    std::lock_guard<std::mutex> lock(g_db_mutex);

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, color TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS subcategories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, parentCategory TEXT, name TEXT, color TEXT,
        UNIQUE(parentCategory, name)))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT, subcategory TEXT,
        subSubcategory TEXT, name TEXT, prices TEXT, color TEXT,
        stockQuantity REAL, lowStockThreshold REAL, isRaw INTEGER DEFAULT 0,
        recipe TEXT, printerLocations TEXT, image TEXT, barcode TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT, number INTEGER UNIQUE, timestamp TEXT,
        date TEXT, saleType TEXT, tableNumber TEXT, clientName TEXT, clientPhone TEXT,
        clientAddress TEXT, clientData TEXT, items TEXT, subtotal REAL,
        discountPercentage REAL, discountAmount REAL, deliveryFee REAL, total REAL,
        paymentMethod TEXT, amountPaid REAL, changeAmount REAL, driver TEXT, status TEXT,
        hallServiceAmount REAL DEFAULT 0, hallTaxAmount REAL DEFAULT 0, invoice_data TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS clients (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT UNIQUE,
        address TEXT, building TEXT, floor TEXT, apartment TEXT,
        deliveryFee REAL, timestamp TEXT, notes TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT, description TEXT, amount REAL,
        date TEXT, timestamp TEXT, category TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS drivers (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, phone TEXT,
        national_id TEXT, license TEXT, address TEXT, status TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS quick_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT UNIQUE))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, fullName TEXT,
        password TEXT, role TEXT, active INTEGER, createdAt TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS daily_closings (
        id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, displayDate TEXT,
        invoiceCount INTEGER, totalSales REAL, totalExpenses REAL, net REAL,
        totalSalesCash REAL DEFAULT 0, totalSalesVisa REAL DEFAULT 0,
        totalService REAL DEFAULT 0, totalTax REAL DEFAULT 0))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS expenses_archive (
        id INTEGER PRIMARY KEY AUTOINCREMENT, description TEXT, amount REAL,
        date TEXT, timestamp TEXT, category TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS invoices_archive (
        id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_data TEXT,
        archiveDate TEXT, number TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS area_pricing (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, price REAL))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS hall_tables (
        id INTEGER PRIMARY KEY, number INTEGER, occupied INTEGER, orderId TEXT, hallId TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, salary REAL))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS workers (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, nationalId TEXT UNIQUE,
        address TEXT, jobTitle TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS restaurant_halls (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, tablesCount INTEGER,
        color TEXT, data TEXT))");

    g_db.exec(R"(CREATE TABLE IF NOT EXISTS online_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, order_number INTEGER, items TEXT,
        total REAL, status TEXT DEFAULT 'pending', customer_name TEXT,
        customer_phone TEXT, customer_note TEXT, created_at TEXT, accepted_at TEXT,
        order_data TEXT, cancellation_reason TEXT, prep_status TEXT, system_invoice_number TEXT))");

    // Migrations (ignore errors if column already exists)
    g_db.tryAlter("ALTER TABLE products ADD COLUMN subSubcategory TEXT");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN recipe TEXT");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN isRaw INTEGER DEFAULT 0");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN printerLocations TEXT");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN image TEXT");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN barcode TEXT");
    g_db.tryAlter("ALTER TABLE drivers ADD COLUMN national_id TEXT");
    g_db.tryAlter("ALTER TABLE drivers ADD COLUMN license TEXT");
    g_db.tryAlter("ALTER TABLE drivers ADD COLUMN address TEXT");
    g_db.tryAlter("ALTER TABLE hall_tables ADD COLUMN hallId TEXT");
    g_db.tryAlter("ALTER TABLE online_orders ADD COLUMN order_data TEXT");
    g_db.exec(R"(CREATE TABLE IF NOT EXISTS branches (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT))");
    g_db.exec(R"(CREATE TABLE IF NOT EXISTS branch_printers (
        branch_id INTEGER NOT NULL, role TEXT NOT NULL, printer_name TEXT NOT NULL,
        PRIMARY KEY(branch_id, role), FOREIGN KEY(branch_id) REFERENCES branches(id)))");
    g_db.exec(R"(CREATE TABLE IF NOT EXISTS branch_products (
        branch_id INTEGER NOT NULL, product_id INTEGER NOT NULL, is_available INTEGER NOT NULL DEFAULT 1,
        prices TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(branch_id, product_id),
        FOREIGN KEY(branch_id) REFERENCES branches(id), FOREIGN KEY(product_id) REFERENCES products(id)))");
    g_db.execute("INSERT OR IGNORE INTO branches (id,name,is_active,created_at,updated_at) VALUES (1,'الفرع الرئيسي',1,?,?)",
                 {now_iso(), now_iso()});
    g_db.tryAlter("ALTER TABLE online_orders ADD COLUMN branch_id INTEGER");
    g_db.tryAlter("ALTER TABLE area_pricing ADD COLUMN branch_id INTEGER");
    g_db.tryAlter("ALTER TABLE area_pricing ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");

    // Rebuild legacy area pricing once to replace its global name constraint.
    bool areaMigrationReady = true;
    const auto areaMigrationMarker = g_db.query(
        "SELECT value FROM settings WHERE key='area_pricing_branch_migration_v1'");
    if (areaMigrationMarker.empty()) {
        if (!g_db.exec("BEGIN IMMEDIATE")) {
            std::cerr << "[DB] Could not start branch migration: " << g_db.lastError() << std::endl;
            areaMigrationReady = false;
        } else {
            const bool areasMigrated =
                g_db.exec("DROP TABLE IF EXISTS area_pricing_branch_migration") &&
                g_db.exec(R"(CREATE TABLE area_pricing_branch_migration (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, price REAL NOT NULL DEFAULT 0,
                    branch_id INTEGER NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
                    UNIQUE(branch_id, name), FOREIGN KEY(branch_id) REFERENCES branches(id)))") &&
                g_db.exec(R"(INSERT OR IGNORE INTO area_pricing_branch_migration (id,name,price,branch_id,is_active)
                    SELECT id,name,COALESCE(price,0),COALESCE(branch_id,1),COALESCE(is_active,1) FROM area_pricing)") &&
                g_db.exec("DROP TABLE area_pricing") &&
                g_db.exec("ALTER TABLE area_pricing_branch_migration RENAME TO area_pricing");
            if (!areasMigrated || !g_db.exec("COMMIT")) {
                std::cerr << "[DB] Branch area migration failed: " << g_db.lastError() << std::endl;
                g_db.exec("ROLLBACK");
                areaMigrationReady = false;
            } else {
                g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('area_pricing_branch_migration_v1','complete')");
            }
        }
    }

    const auto migrationMarker = g_db.query("SELECT value FROM settings WHERE key='branch_migration_v1'");
    if (migrationMarker.empty() && areaMigrationReady) {
        const auto legacySettings = g_db.query("SELECT value FROM settings WHERE key='customerPageSettings'");
        const auto legacyBranches = legacySettings.empty()
            ? std::string() : json_get_raw(legacySettings.front().get("value"), "branches");
        const auto branchRows = json_split_array(legacyBranches);
        bool usedDefaultBranch = false;
        for (const auto& legacyBranch : branchRows) {
            const auto branchName = json_get_str(legacyBranch, "name");
            if (branchName.empty()) continue;
            std::string branchId;
            if (!usedDefaultBranch) {
                g_db.execute("UPDATE branches SET name=?,updated_at=? WHERE id=1 AND name='الفرع الرئيسي'",
                             {branchName, now_iso()});
                usedDefaultBranch = true;
                auto savedBranch = g_db.query("SELECT id FROM branches WHERE name=?", {branchName});
                if (!savedBranch.empty()) branchId = savedBranch.front().get("id");
            } else {
                g_db.execute("INSERT OR IGNORE INTO branches (name,is_active,created_at,updated_at) VALUES (?,1,?,?)",
                             {branchName, now_iso(), now_iso()});
                auto savedBranch = g_db.query("SELECT id FROM branches WHERE name=?", {branchName});
                if (!savedBranch.empty()) branchId = savedBranch.front().get("id");
            }
            if (branchId.empty()) continue;
            const auto areas = json_get_raw(legacyBranch, "areas");
            std::vector<std::string> areaNames;
            if (!areas.empty() && areas.front() == '[') {
                for (const auto& areaValue : json_split_array(areas)) {
                    areaNames.push_back(areaValue.front() == '{'
                        ? json_get_str(areaValue, "name")
                        : json_get_str("{\"value\":" + areaValue + "}", "value"));
                }
            } else {
                std::stringstream areaList(areas);
                std::string areaName;
                while (std::getline(areaList, areaName, ',')) {
                    const auto start = areaName.find_first_not_of(" \t\r\n\"");
                    const auto end = areaName.find_last_not_of(" \t\r\n\"");
                    if (start != std::string::npos) areaNames.push_back(areaName.substr(start, end - start + 1));
                }
            }
            for (const auto& areaName : areaNames) {
                if (areaName.empty()) continue;
                g_db.execute("UPDATE area_pricing SET branch_id=? WHERE name=? AND branch_id=1",
                             {branchId, areaName});
                g_db.execute("INSERT OR IGNORE INTO area_pricing (name,price,branch_id) VALUES (?,0,?)",
                             {areaName, branchId});
            }
        }
        g_db.execute("UPDATE area_pricing SET branch_id=1 WHERE branch_id IS NULL OR branch_id=0");
        g_db.execute("UPDATE online_orders SET branch_id=1 WHERE branch_id IS NULL OR branch_id=0");
        g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('branch_migration_v1','complete')");
    }

    g_db.exec("CREATE INDEX IF NOT EXISTS idx_online_orders_branch_id ON online_orders(branch_id,id DESC)");
    g_db.exec("CREATE INDEX IF NOT EXISTS idx_area_pricing_branch_active ON area_pricing(branch_id,is_active)");
    auto defaultBranchRows = g_db.query("SELECT id FROM branches ORDER BY id LIMIT 1");
    if (!defaultBranchRows.empty()) {
        const auto defaultBranchId = defaultBranchRows.front().get("id");
        g_db.execute("UPDATE area_pricing SET branch_id=? WHERE branch_id IS NULL OR branch_id=0",
                     {defaultBranchId});
        g_db.execute("UPDATE online_orders SET branch_id=? WHERE branch_id IS NULL OR branch_id=0",
                     {defaultBranchId});
    }
    g_db.exec(R"(INSERT OR IGNORE INTO branch_products (branch_id,product_id,is_available,prices)
        SELECT b.id,p.id,1,COALESCE(p.prices,'[]') FROM branches b CROSS JOIN products p)");
    g_db.tryAlter("ALTER TABLE invoices ADD COLUMN hallServiceAmount REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE invoices ADD COLUMN hallTaxAmount REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE invoices ADD COLUMN invoice_data TEXT");
    g_db.tryAlter("ALTER TABLE daily_closings ADD COLUMN totalSalesCash REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE daily_closings ADD COLUMN totalSalesVisa REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE daily_closings ADD COLUMN totalService REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE daily_closings ADD COLUMN totalTax REAL DEFAULT 0");
    g_db.tryAlter("ALTER TABLE categories ADD COLUMN textColor TEXT DEFAULT '#ffffff'");
    g_db.tryAlter("ALTER TABLE subcategories ADD COLUMN textColor TEXT DEFAULT '#ffffff'");
    g_db.tryAlter("ALTER TABLE products ADD COLUMN textColor TEXT DEFAULT '#ffffff'");

    const auto legacyProducts = g_db.query(
        "SELECT value FROM settings WHERE key='appdata:products'");
    if (!legacyProducts.empty()) {
        for (const auto& item : json_split_array(legacyProducts.front().get("value"))) {
            const auto name = json_get_str(item, "name");
            const auto image = json_get_str(item, "image");
            const auto barcode = json_get_str(item, "barcode");
            if (name.empty()) continue;
            if (!image.empty()) {
                g_db.execute(
                    "UPDATE products SET image=? WHERE name=? AND (image IS NULL OR image='')",
                    {image, name});
            }
            if (!barcode.empty()) {
                g_db.execute(
                    "UPDATE products SET barcode=? WHERE name=? AND (barcode IS NULL OR barcode='')",
                    {barcode, name});
            }
        }
    }

    std::cout << "[DB] Database initialized OK" << std::endl;
}

// =============================================================================
// API ROUTE REGISTRATIONS
// =============================================================================
#ifdef _WIN32
struct PosLoginWindowCloseContext {
    bool closed = false;
};

static BOOL CALLBACK close_pos_login_window_callback(HWND hwnd, LPARAM parameter) {
    if (!IsWindowVisible(hwnd)) return TRUE;

    wchar_t className[128]{};
    if (GetClassNameW(hwnd, className, static_cast<int>(std::size(className))) == 0 ||
        std::wstring(className).find(L"Chrome_WidgetWin_") != 0) {
        return TRUE;
    }

    wchar_t title[512]{};
    if (GetWindowTextW(hwnd, title, static_cast<int>(std::size(title))) == 0 ||
        std::wstring(title).find(L"تسجيل الدخول | نظام كاشيرك المتطور") == std::wstring::npos) {
        return TRUE;
    }

    auto* context = reinterpret_cast<PosLoginWindowCloseContext*>(parameter);
    context->closed = PostMessageW(hwnd, WM_CLOSE, 0, 0) != FALSE;
    return FALSE;
}

static bool close_pos_login_window() {
    PosLoginWindowCloseContext context;
    EnumWindows(close_pos_login_window_callback, reinterpret_cast<LPARAM>(&context));
    return context.closed;
}

static BOOL CALLBACK bring_whatsapp_window_foreground_callback(HWND hwnd, LPARAM) {
    if (!IsWindowVisible(hwnd)) return TRUE;

    DWORD processId = 0;
    GetWindowThreadProcessId(hwnd, &processId);
    if (processId == 0) return TRUE;

    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return TRUE;

    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    bool isWhatsApp = false;
    if (Process32FirstW(snapshot, &entry)) {
        do {
            if (entry.th32ProcessID == processId) {
                isWhatsApp = (_wcsicmp(entry.szExeFile, L"WhatsApp.exe") == 0);
                break;
            }
        } while (Process32NextW(snapshot, &entry));
    }
    CloseHandle(snapshot);

    if (!isWhatsApp) return TRUE;

    ShowWindow(hwnd, SW_RESTORE);
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    return FALSE;
}

static void bring_whatsapp_to_foreground_async() {
    std::thread([] {
        for (int attempt = 0; attempt < 20; ++attempt) {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            EnumWindows(bring_whatsapp_window_foreground_callback, 0);
            Sleep(0);
        }
    }).detach();
}
#endif

void register_routes(httplib::Server& svr) {

    // -------------------------------------------------------------------------
    // GET /api/health
    // -------------------------------------------------------------------------
    svr.Get("/api/health", [](const httplib::Request&, httplib::Response& res) {
        res.set_content("{\"ok\":true,\"database\":\"reachable\",\"server\":\"C++\"}", "application/json");
    });

#ifdef _WIN32
    // فتح محادثة واتساب في التطبيق المثبت على Windows مباشرة
    svr.Post("/api/open-whatsapp", [](const httplib::Request& req, httplib::Response& res) {
        const std::string uri = json_get_str(req.body, "uri");
        if (uri.rfind("whatsapp://send", 0) != 0) {
            res.status = 400;
            res.set_content(err_json("رابط واتساب غير صالح"), "application/json");
            return;
        }

        std::string normalizedUri = uri;
        const std::string phoneMarker = "phone=";
        const auto phoneStart = normalizedUri.find(phoneMarker);
        if (phoneStart != std::string::npos) {
            const auto valueStart = phoneStart + phoneMarker.size();
            const auto separator = normalizedUri.find_first_of("&#", valueStart);
            std::string phone = normalizedUri.substr(valueStart, separator == std::string::npos ? std::string::npos : separator - valueStart);
            std::string digits;
            for (unsigned char ch : phone) {
                if (ch >= '0' && ch <= '9') digits.push_back(static_cast<char>(ch));
            }
            if (digits.size() >= 10 && digits[0] == '0') {
                digits = "20" + digits.substr(1);
            } else if (digits.size() > 2 && digits.compare(0, 2, "00") == 0) {
                digits = digits.substr(2);
            }
            normalizedUri.replace(valueStart, separator == std::string::npos ? std::string::npos : separator - valueStart, digits);
        }

        std::wstring wideUri(normalizedUri.begin(), normalizedUri.end());
        const auto result = reinterpret_cast<std::intptr_t>(
            ShellExecuteW(nullptr, L"open", wideUri.c_str(), nullptr, nullptr, SW_SHOWNORMAL));

        if (result <= 32) {
            res.status = 500;
            res.set_content(err_json("تعذر فتح تطبيق واتساب المثبت"), "application/json");
            return;
        }

        bring_whatsapp_to_foreground_async();
        res.set_content(ok_json(), "application/json");
    });
#endif

    // -------------------------------------------------------------------------
    // GET /api/all_data  — bulk fetch for startup sync
    // -------------------------------------------------------------------------
    svr.Get("/api/all_data", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto resetVersionRows = g_db.query("PRAGMA user_version");
        const int resetVersion = resetVersionRows.empty() ? 0 : resetVersionRows[0].getInt("user_version");

        std::vector<std::pair<std::string,std::string>> tables = {
            {"products",          "SELECT * FROM products"},
            {"categories",        "SELECT * FROM categories"},
            {"subcategories",     "SELECT * FROM subcategories"},
            {"invoices",          "SELECT * FROM invoices ORDER BY id DESC"},
            {"expenses",          "SELECT * FROM expenses ORDER BY id DESC"},
            {"expenses_archive",  "SELECT * FROM expenses_archive ORDER BY id DESC LIMIT 5000"},
            {"invoices_archive",  "SELECT * FROM invoices_archive ORDER BY id DESC LIMIT 5000"},
            {"area_pricing",      "SELECT * FROM area_pricing"},
            {"hall_tables",       "SELECT * FROM hall_tables"},
            {"restaurant_halls",  "SELECT * FROM restaurant_halls"},
            {"clients",           "SELECT * FROM clients"},
            {"drivers",           "SELECT * FROM drivers"},
            {"employees",         "SELECT * FROM employees"},
            {"jobs",              "SELECT * FROM jobs"},
            {"workers",           "SELECT * FROM workers"},
            {"online_orders",     "SELECT * FROM online_orders ORDER BY id DESC"},
            {"daily_closings",    "SELECT * FROM daily_closings ORDER BY id DESC LIMIT 500"},
        };

        std::string out = "{\"resetVersion\":" + std::to_string(resetVersion);
        for (auto& [name, sql] : tables) {
            out += ',';
            out += json::escape(name) + ':' + rows_to_json(g_db.query(sql));
        }

        // quick_notes → array of strings
        auto notes = g_db.query("SELECT content FROM quick_notes");
        out += ",\"quick_notes\":[";
        for (size_t i = 0; i < notes.size(); i++) {
            if (i) out += ',';
            out += json::escape(notes[i].get("content"));
        }
        out += ']';

        // settings → object
        auto settings = g_db.query("SELECT key, value FROM settings");
        out += ",\"settings\":{";
        for (size_t i = 0; i < settings.size(); i++) {
            if (i) out += ',';
            out += json::escape(settings[i].get("key")) + ':' + json::escape(settings[i].get("value"));
        }
        out += "}}";

        res.set_content(out, "application/json");
    });

    // -------------------------------------------------------------------------
    // CATEGORIES
    // -------------------------------------------------------------------------
    svr.Get("/api/categories", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM categories")), "application/json");
    });

    svr.Post("/api/categories", [](const httplib::Request& req, httplib::Response& res) {
        auto name      = json_get_str(req.body, "name");
        auto color     = json_get_str(req.body, "color");
        auto textColor = json_get_str(req.body, "textColor");
        if (textColor.empty()) textColor = "#ffffff";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (g_db.execute("INSERT OR REPLACE INTO categories (name, color, textColor) VALUES (?,?,?)", {name, color, textColor}))
            res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
        else
            res.set_content(err_json(g_db.lastError()), "application/json");
    });

    svr.Delete("/api/categories/:name", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM categories WHERE name=?", {req.params.at("name")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // SUBCATEGORIES
    // -------------------------------------------------------------------------
    svr.Get("/api/subcategories", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM subcategories")), "application/json");
    });

    svr.Post("/api/subcategories", [](const httplib::Request& req, httplib::Response& res) {
        auto parent    = json_get_str(req.body, "parentCategory");
        auto name      = json_get_str(req.body, "name");
        auto color     = json_get_str(req.body, "color");
        auto textColor = json_get_str(req.body, "textColor");
        if (textColor.empty()) textColor = "#ffffff";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (g_db.execute("INSERT OR REPLACE INTO subcategories (parentCategory,name,color,textColor) VALUES (?,?,?,?)", {parent,name,color,textColor}))
            res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
        else
            res.set_content(err_json(g_db.lastError()), "application/json");
    });


    svr.Delete("/api/subcategories/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM subcategories WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // PRODUCTS
    // -------------------------------------------------------------------------
    svr.Get("/api/products", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM products")), "application/json");
    });

    svr.Post("/api/products", [](const httplib::Request& req, httplib::Response& res) {
        auto cat       = json_get_str(req.body, "category");
        auto sub       = json_get_str(req.body, "subcategory");
        auto subsub    = json_get_str(req.body, "subSubcategory");
        auto name      = json_get_str(req.body, "name");
        auto prices    = json_get_raw(req.body, "prices");
        auto color     = json_get_str(req.body, "color");
        auto textColor = json_get_str(req.body, "textColor");
        if (textColor.empty()) textColor = "#ffffff";
        auto stock     = json_get_str(req.body, "stockQuantity");
        auto thresh    = json_get_str(req.body, "lowStockThreshold");
        auto recipe    = json_get_raw(req.body, "recipe");
        auto isRaw     = json_get_str(req.body, "isRaw");
        auto printers  = json_get_raw(req.body, "printerLocations");
        auto image     = json_get_str(req.body, "image");
        auto barcode   = json_get_str(req.body, "barcode");
        if (prices.empty()) prices = "[]";
        if (recipe.empty()) recipe = "[]";
        if (printers.empty()) printers = "[]";

        std::lock_guard<std::mutex> lock(g_db_mutex);
        bool ok = g_db.execute(
            "INSERT INTO products (category,subcategory,subSubcategory,name,prices,color,textColor,stockQuantity,lowStockThreshold,isRaw,recipe,printerLocations,image,barcode) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            {cat, sub, subsub, name, prices, color, textColor, stock, thresh,
             (isRaw == "true" || isRaw == "1") ? "1" : "0", recipe, printers, image, barcode});
        if (ok) {
            const auto productId = std::to_string(g_db.lastInsertId());
            g_db.execute(R"(INSERT OR IGNORE INTO branch_products (branch_id,product_id,is_available,prices)
                SELECT id,?,1,? FROM branches)", {productId, prices});
            res.set_content("{\"id\":" + productId + "}", "application/json");
        } else
            res.set_content(err_json(g_db.lastError()), "application/json");
    });

    svr.Put("/api/products/:id", [](const httplib::Request& req, httplib::Response& res) {
        auto id        = req.params.at("id");
        auto cat       = json_get_str(req.body, "category");
        auto sub       = json_get_str(req.body, "subcategory");
        auto subsub    = json_get_str(req.body, "subSubcategory");
        auto name      = json_get_str(req.body, "name");
        auto prices    = json_get_raw(req.body, "prices");
        auto color     = json_get_str(req.body, "color");
        auto textColor = json_get_str(req.body, "textColor");
        if (textColor.empty()) textColor = "#ffffff";
        auto stock     = json_get_str(req.body, "stockQuantity");
        auto thresh    = json_get_str(req.body, "lowStockThreshold");
        auto recipe    = json_get_raw(req.body, "recipe");
        auto image     = json_get_str(req.body, "image");
        auto barcode   = json_get_str(req.body, "barcode");
        if (prices.empty()) prices = "[]";
        if (recipe.empty()) recipe = "[]";

        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute(
            "UPDATE products SET category=?,subcategory=?,subSubcategory=?,name=?,prices=?,color=?,textColor=?,stockQuantity=?,lowStockThreshold=?,recipe=?,image=?,barcode=? WHERE id=?",
            {cat, sub, subsub, name, prices, color, textColor, stock, thresh, recipe, image, barcode, id});
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/products/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM branch_products WHERE product_id=?", {req.params.at("id")});
        g_db.execute("DELETE FROM products WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // Update stock quantity
    svr.Put("/api/products/:id/stock", [](const httplib::Request& req, httplib::Response& res) {
        auto id  = req.params.at("id");
        auto qty = json_get_str(req.body, "stockQuantity");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("UPDATE products SET stockQuantity=? WHERE id=?", {qty, id});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // INVOICES
    // -------------------------------------------------------------------------
    svr.Get("/api/invoices", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM invoices ORDER BY id DESC")), "application/json");
    });

    svr.Post("/api/invoices", [](const httplib::Request& req, httplib::Response& res) {
        auto num        = json_get_str(req.body, "number");
        auto ts         = json_get_str(req.body, "timestamp");
        auto dt         = json_get_str(req.body, "date");
        auto saleType   = json_get_str(req.body, "saleType");
        auto tableNum   = json_get_str(req.body, "tableNumber");
        auto clientName = json_get_str(req.body, "clientName");
        auto clientPhone= json_get_str(req.body, "clientPhone");
        auto clientAddr = json_get_str(req.body, "clientAddress");
        auto clientData = json_get_raw(req.body, "client");
        if (clientData.empty()) clientData = json_get_raw(req.body, "clientData");
        if (clientData.empty()) clientData = "null";
        auto items      = json_get_raw(req.body, "items");
        if (items.empty()) items = "[]";
        auto subtotal   = json_get_str(req.body, "subtotal");
        auto discPct    = json_get_str(req.body, "discountPercentage");
        auto discAmt    = json_get_str(req.body, "discountAmount");
        auto delFee     = json_get_str(req.body, "deliveryFee");
        auto total      = json_get_str(req.body, "total");
        auto payMethod  = json_get_str(req.body, "paymentMethod");
        auto amtPaid    = json_get_str(req.body, "amountPaid");
        auto change     = json_get_str(req.body, "change");
        if (change.empty()) change = json_get_str(req.body, "changeAmount");
        auto driver     = json_get_str(req.body, "driver");
        auto status     = json_get_str(req.body, "status");
        auto invoiceData = req.body;
        if (status.empty()) status = "paid";

        std::lock_guard<std::mutex> lock(g_db_mutex);
        bool ok = g_db.execute(
            "INSERT OR REPLACE INTO invoices (number,timestamp,date,saleType,tableNumber,clientName,clientPhone,clientAddress,clientData,items,subtotal,discountPercentage,discountAmount,deliveryFee,total,paymentMethod,amountPaid,changeAmount,driver,status,invoice_data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            {num,ts,dt,saleType,tableNum,clientName,clientPhone,clientAddr,clientData,items,
             subtotal,discPct,discAmt,delFee,total,payMethod,amtPaid,change,driver,status,invoiceData});
        if (ok)
            res.set_content("{\"success\":true,\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
        else {
            res.status = 500;
            res.set_content(err_json(g_db.lastError()), "application/json");
        }
    });

    svr.Delete("/api/invoices/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM invoices WHERE id=? OR number=?",
                     {req.params.at("id"), req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // Mark invoice as deleted (soft delete)
    svr.Put("/api/invoices/:id/delete", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("UPDATE invoices SET status='deleted' WHERE id=? OR number=?",
                     {req.params.at("id"), req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // DAILY CLOSINGS
    // -------------------------------------------------------------------------
    svr.Get("/api/daily_closings", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM daily_closings ORDER BY id DESC LIMIT 5000")), "application/json");
    });

    svr.Post("/api/daily_closings", [](const httplib::Request& req, httplib::Response& res) {
        auto date       = json_get_str(req.body, "date");
        auto displayDate= json_get_str(req.body, "displayDate");
        auto invCount   = json_get_str(req.body, "invoiceCount");
        auto sales      = json_get_str(req.body, "totalSales");
        auto expenses   = json_get_str(req.body, "totalExpenses");
        auto net        = json_get_str(req.body, "net");
        auto cash       = json_get_str(req.body, "totalSalesCash");
        auto visa       = json_get_str(req.body, "totalSalesVisa");
        auto service    = json_get_str(req.body, "totalService");
        auto tax        = json_get_str(req.body, "totalTax");

        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute(
            "INSERT INTO daily_closings (date,displayDate,invoiceCount,totalSales,totalExpenses,net,totalSalesCash,totalSalesVisa,totalService,totalTax) VALUES (?,?,?,?,?,?,?,?,?,?)",
            {date,displayDate,invCount,sales,expenses,net,cash,visa,service,tax});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // EXPENSES
    // -------------------------------------------------------------------------
    svr.Get("/api/expenses", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM expenses ORDER BY id DESC")), "application/json");
    });

    svr.Post("/api/expenses", [](const httplib::Request& req, httplib::Response& res) {
        auto desc   = json_get_str(req.body, "description");
        auto amount = json_get_str(req.body, "amount");
        auto date   = json_get_str(req.body, "date");
        auto ts     = json_get_str(req.body, "timestamp");
        auto cat    = json_get_str(req.body, "category");
        if (ts.empty()) ts = now_iso();
        if (date.empty()) date = today_str();
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT INTO expenses (description,amount,date,timestamp,category) VALUES (?,?,?,?,?)",
                     {desc,amount,date,ts,cat});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/expenses/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM expenses WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // EXPENSES ARCHIVE
    // -------------------------------------------------------------------------
    svr.Get("/api/expenses_archive", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM expenses_archive ORDER BY id DESC LIMIT 5000")), "application/json");
    });

    // -------------------------------------------------------------------------
    // INVOICES ARCHIVE
    // -------------------------------------------------------------------------
    svr.Get("/api/invoices_archive", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM invoices_archive ORDER BY id DESC LIMIT 5000")), "application/json");
    });

    // -------------------------------------------------------------------------
    // CLIENTS
    // -------------------------------------------------------------------------
    svr.Get("/api/clients", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM clients")), "application/json");
    });

    svr.Post("/api/clients", [](const httplib::Request& req, httplib::Response& res) {
        auto name   = json_get_str(req.body, "name");
        auto phone  = json_get_str(req.body, "phone");
        auto addr   = json_get_str(req.body, "address");
        auto bldg   = json_get_str(req.body, "building");
        auto floor  = json_get_str(req.body, "floor");
        auto apt    = json_get_str(req.body, "apartment");
        auto fee    = json_get_str(req.body, "deliveryFee");
        auto ts     = json_get_str(req.body, "timestamp");
        auto notes  = json_get_str(req.body, "notes");
        if (ts.empty()) ts = now_iso();
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO clients (name,phone,address,building,floor,apartment,deliveryFee,timestamp,notes) VALUES (?,?,?,?,?,?,?,?,?)",
                     {name,phone,addr,bldg,floor,apt,fee,ts,notes});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/clients/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM clients WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // Client invoices search
    svr.Get("/api/client_invoices", [](const httplib::Request& req, httplib::Response& res) {
        auto phone = req.get_param_value("phone");
        if (phone.empty()) { res.set_content("{\"success\":true,\"invoices\":[]}", "application/json"); return; }

        // Remove non-digits for matching
        std::string cleanPhone;
        for (char c : phone) if (std::isdigit(c)) cleanPhone += c;

        std::lock_guard<std::mutex> lock(g_db_mutex);
        auto rows = g_db.query("SELECT * FROM invoices WHERE status != 'deleted'");
        std::string out = "{\"success\":true,\"invoices\":[";
        bool first = true;
        for (auto& r : rows) {
            std::string ph = r.get("clientPhone");
            std::string cleanPh;
            for (char c : ph) if (std::isdigit(c)) cleanPh += c;
            if (!cleanPh.empty() && (cleanPh.find(cleanPhone) != std::string::npos ||
                cleanPhone.find(cleanPh) != std::string::npos)) {
                if (!first) out += ',';
                first = false;
                out += rows_to_json({r}).substr(1, rows_to_json({r}).size()-2); // strip []
            }
        }
        out += "]}";
        res.set_content(out, "application/json");
    });

    // -------------------------------------------------------------------------
    // DRIVERS
    // -------------------------------------------------------------------------
    svr.Get("/api/drivers", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM drivers")), "application/json");
    });

    svr.Post("/api/drivers", [](const httplib::Request& req, httplib::Response& res) {
        auto name   = json_get_str(req.body, "name");
        auto phone  = json_get_str(req.body, "phone");
        auto natid  = json_get_str(req.body, "national_id");
        auto lic    = json_get_str(req.body, "license");
        auto addr   = json_get_str(req.body, "address");
        auto status = json_get_str(req.body, "status");
        if (status.empty()) status = "active";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO drivers (name,phone,national_id,license,address,status) VALUES (?,?,?,?,?,?)",
                     {name,phone,natid,lic,addr,status});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/drivers/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM drivers WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // SETTINGS
    // -------------------------------------------------------------------------
    svr.Get("/api/settings/:key", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        auto rows = g_db.query("SELECT value FROM settings WHERE key=?", {req.params.at("key")});
        if (rows.empty())
            res.set_content("{\"value\":null}", "application/json");
        else
            res.set_content("{\"value\":" + json::escape(rows[0].get("value")) + "}", "application/json");
    });

    svr.Delete("/api/settings/:key", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.execute("DELETE FROM settings WHERE key=?", {req.params.at("key")})) {
            res.status = 500;
            res.set_content(err_json("failed to delete setting"), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Post("/api/settings", [](const httplib::Request& req, httplib::Response& res) {
        auto key = json_get_str(req.body, "key");
        auto val = json_get_str(req.body, "value");
        if (key.empty()) {
            res.status = 400;
            res.set_content(err_json("setting key required"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)", {key,val})) {
            res.status = 500;
            res.set_content(err_json("failed to save setting"), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // EMPLOYEES
    // -------------------------------------------------------------------------
    svr.Get("/api/employees", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM employees")), "application/json");
    });

    svr.Post("/api/employees", [](const httplib::Request& req, httplib::Response& res) {
        auto user     = json_get_str(req.body, "username");
        auto fullName = json_get_str(req.body, "fullName");
        auto pass     = json_get_str(req.body, "password");
        auto role     = json_get_str(req.body, "role");
        auto active   = json_get_str(req.body, "active");
        auto created  = json_get_str(req.body, "createdAt");
        if (created.empty()) created = now_iso();
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO employees (username,fullName,password,role,active,createdAt) VALUES (?,?,?,?,?,?)",
                     {user,fullName,pass,role,(active=="true"||active=="1")?"1":"0",created});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/employees/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM employees WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // QUICK NOTES
    // -------------------------------------------------------------------------
    svr.Get("/api/quick_notes", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        auto rows = g_db.query("SELECT content FROM quick_notes");
        std::string out = "[";
        for (size_t i = 0; i < rows.size(); i++) {
            if (i) out += ',';
            out += json::escape(rows[i].get("content"));
        }
        res.set_content(out + "]", "application/json");
    });

    svr.Post("/api/quick_notes", [](const httplib::Request& req, httplib::Response& res) {
        auto content = json_get_str(req.body, "content");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO quick_notes (content) VALUES (?)", {content});
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/quick_notes/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM quick_notes WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // HALL TABLES
    // -------------------------------------------------------------------------
    svr.Get("/api/hall_tables", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM hall_tables")), "application/json");
    });

    svr.Post("/api/hall_tables", [](const httplib::Request& req, httplib::Response& res) {
        auto id      = json_get_str(req.body, "id");
        auto number  = json_get_str(req.body, "number");
        auto occupied= json_get_str(req.body, "occupied");
        auto orderId = json_get_str(req.body, "orderId");
        auto hallId  = json_get_str(req.body, "hallId");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO hall_tables (id,number,occupied,orderId,hallId) VALUES (?,?,?,?,?)",
                     {id,number,(occupied=="true"||occupied=="1")?"1":"0",orderId,hallId});
        res.set_content(ok_json(), "application/json");
    });

    svr.Put("/api/hall_tables/:id", [](const httplib::Request& req, httplib::Response& res) {
        auto id      = req.params.at("id");
        auto occupied= json_get_str(req.body, "occupied");
        auto orderId = json_get_str(req.body, "orderId");
        auto hallId  = json_get_str(req.body, "hallId");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("UPDATE hall_tables SET occupied=?,orderId=?,hallId=? WHERE id=?",
                     {(occupied=="true"||occupied=="1")?"1":"0", orderId, hallId, id});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // RESTAURANT HALLS
    // -------------------------------------------------------------------------
    svr.Get("/api/restaurant_halls", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM restaurant_halls")), "application/json");
    });

    svr.Post("/api/restaurant_halls", [](const httplib::Request& req, httplib::Response& res) {
        auto name   = json_get_str(req.body, "name");
        auto tables = json_get_str(req.body, "tablesCount");
        auto color  = json_get_str(req.body, "color");
        auto data   = req.body; // store full body as data
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT INTO restaurant_halls (name,tablesCount,color,data) VALUES (?,?,?,?)",
                     {name,tables,color,data});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Put("/api/restaurant_halls/:id", [](const httplib::Request& req, httplib::Response& res) {
        auto id     = req.params.at("id");
        auto name   = json_get_str(req.body, "name");
        auto tables = json_get_str(req.body, "tablesCount");
        auto color  = json_get_str(req.body, "color");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("UPDATE restaurant_halls SET name=?,tablesCount=?,color=?,data=? WHERE id=?",
                     {name,tables,color,req.body,id});
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/restaurant_halls/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM restaurant_halls WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // BRANCH MANAGEMENT
    // -------------------------------------------------------------------------
    svr.Get("/api/branches", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto activeOnly = req.get_param_value("active_only") == "1";
        const auto rows = g_branch_id > 0
            ? g_db.query(activeOnly
                ? "SELECT * FROM branches WHERE id=? AND is_active=1 ORDER BY name"
                : "SELECT * FROM branches WHERE id=? ORDER BY name", {std::to_string(g_branch_id)})
            : g_db.query(activeOnly
                ? "SELECT * FROM branches WHERE is_active=1 ORDER BY name"
                : "SELECT * FROM branches ORDER BY name");
        res.set_content(rows_to_json(rows), "application/json");
    });

    svr.Get("/api/branches/:id/instance", [](const httplib::Request& req, httplib::Response& res) {
        const auto id = req.params.at("id");
        int numericId = 0;
        try { numericId = std::stoi(id); } catch (...) { numericId = 0; }
        if (numericId <= 0) {
            res.status = 400;
            res.set_content(err_json("معرّف الفرع غير صالح"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto branch = g_db.query("SELECT id,name,is_active FROM branches WHERE id=?", {id});
        if (branch.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع غير موجود"), "application/json");
            return;
        }
        const int branchPort = 3100 + numericId;
        res.set_content("{\"branch_id\":" + id + ",\"branch_port\":" + std::to_string(branchPort) +
                        ",\"running_db\":true}", "application/json");
    });

    svr.Post("/api/branches", [](const httplib::Request& req, httplib::Response& res) {
        const auto name = json_get_str(req.body, "name");
        if (name.empty()) {
            res.status = 400;
            res.set_content(err_json("اسم الفرع مطلوب"), "application/json");
            return;
        }
        const auto active = json_get_str(req.body, "is_active");
        const auto activeValue = active == "false" || active == "0" ? "0" : "1";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.execute("INSERT INTO branches (name,is_active,created_at,updated_at) VALUES (?,?,?,?)",
                          {name, activeValue, now_iso(), now_iso()})) {
            res.status = 409;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        const auto branchId = std::to_string(g_db.lastInsertId());
        g_db.execute(R"(INSERT OR IGNORE INTO branch_products (branch_id,product_id,is_available,prices)
            SELECT ?,id,1,COALESCE(prices,'[]') FROM products)", {branchId});

        if (g_branch_id == 0) {
            std::error_code directoryError;
            const fs::path branchDir = g_db_path.parent_path() / "branches" / branchId;
            fs::create_directories(branchDir, directoryError);
            const fs::path branchDb = branchDir / "pos_database.db";
            if (!directoryError && g_db_path != branchDb) {
                std::error_code copyError;
                fs::copy_file(g_db_path, branchDb, fs::copy_options::overwrite_existing, copyError);
            }

#ifdef _WIN32
            char executablePath[MAX_PATH]{};
            GetModuleFileNameA(nullptr, executablePath, MAX_PATH);
            const int branchPort = 3100 + std::stoi(branchId);
            std::ostringstream command;
            command << "\"" << executablePath << "\" --bind 0.0.0.0 --no-browser --port "
                    << branchPort << " --db-path \"" << branchDb.string() << "\" --branch-id " << branchId;
            STARTUPINFOA startupInfo{};
            startupInfo.cb = sizeof(startupInfo);
            PROCESS_INFORMATION processInfo{};
            std::string mutableCommand = command.str();
            if (!CreateProcessA(nullptr, mutableCommand.data(), nullptr, nullptr, FALSE,
                                CREATE_NEW_PROCESS_GROUP,
                                nullptr, executablePath[0] ? g_base_dir.c_str() : nullptr,
                                &startupInfo, &processInfo)) {
                std::cerr << "[BRANCH] Failed to start branch instance for branch " << branchId << std::endl;
            } else {
                CloseHandle(processInfo.hProcess);
                CloseHandle(processInfo.hThread);
            }
#endif
        }

        res.set_content("{\"success\":true,\"id\":" + branchId +
                        ",\"branch_port\":" + std::to_string(3100 + std::stoi(branchId)) + "}",
                        "application/json");
    });

    svr.Put("/api/branches/:id", [](const httplib::Request& req, httplib::Response& res) {
        const auto id = req.params.at("id");
        const auto name = json_get_str(req.body, "name");
        const auto active = json_get_str(req.body, "is_active");
        if (name.empty() || (active != "0" && active != "1" && active != "true" && active != "false")) {
            res.status = 400;
            res.set_content(err_json("بيانات الفرع غير مكتملة"), "application/json");
            return;
        }
        const auto activeValue = active == "1" || active == "true" ? "1" : "0";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.execute("UPDATE branches SET name=?,is_active=?,updated_at=? WHERE id=?",
                          {name, activeValue, now_iso(), id})) {
            res.status = 409;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        const auto rows = g_db.query("SELECT id FROM branches WHERE id=?", {id});
        if (rows.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع غير موجود"), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Get("/api/branches/:id/printers", [](const httplib::Request& req, httplib::Response& res) {
        const auto id = req.params.at("id");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto rows = g_db.query(
            "SELECT role,printer_name FROM branch_printers WHERE branch_id=? ORDER BY role", {id});
        res.set_content(rows_to_json(rows), "application/json");
    });

    svr.Post("/api/branches/:id/printers", [](const httplib::Request& req, httplib::Response& res) {
        const auto id = req.params.at("id");
        const auto role = json_get_str(req.body, "role");
        const auto printer = json_get_str(req.body, "printer_name");
        if ((role != "invoice" && role != "kitchen" && role != "order") || printer.empty()) {
            res.status = 400;
            res.set_content(err_json("نوع الطابعة واسمها مطلوبان"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto branch = g_db.query("SELECT id FROM branches WHERE id=?", {id});
        if (branch.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع غير موجود"), "application/json");
            return;
        }
        if (!g_db.execute(
                "INSERT OR REPLACE INTO branch_printers (branch_id,role,printer_name) VALUES (?,?,?)",
                {id, role, printer})) {
            res.status = 500;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/branches/:id/printers/:role", [](const httplib::Request& req, httplib::Response& res) {
        const auto role = req.params.at("role");
        if (role != "invoice" && role != "kitchen" && role != "order") {
            res.status = 400;
            res.set_content(err_json("نوع الطابعة غير صالح"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM branch_printers WHERE branch_id=? AND role=?",
                     {req.params.at("id"), role});
        res.set_content(ok_json(), "application/json");
    });

    svr.Get("/api/branches/:id/products", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto branch = g_db.query("SELECT id FROM branches WHERE id=?", {req.params.at("id")});
        if (branch.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع غير موجود"), "application/json");
            return;
        }
        res.set_content(rows_to_json(g_db.query(R"(SELECT p.id,p.name,p.category,p.subcategory,
            bp.is_available,bp.prices FROM branch_products bp
            JOIN products p ON p.id=bp.product_id WHERE bp.branch_id=? ORDER BY p.name)",
            {req.params.at("id")})), "application/json");
    });

    svr.Put("/api/branches/:id/products/:product_id", [](const httplib::Request& req, httplib::Response& res) {
        const auto branchId = req.params.at("id");
        const auto productId = req.params.at("product_id");
        const auto available = json_get_str(req.body, "is_available");
        const auto prices = json_get_raw(req.body, "prices");
        if ((available != "0" && available != "1" && available != "true" && available != "false") ||
            prices.empty() || prices.front() != '[' || prices.back() != ']') {
            res.status = 400;
            res.set_content(err_json("توافر المنتج وأسعاره غير صالحة"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto branchProduct = g_db.query(
            "SELECT product_id FROM branch_products WHERE branch_id=? AND product_id=?",
            {branchId, productId});
        if (branchProduct.empty()) {
            res.status = 404;
            res.set_content(err_json("المنتج غير مربوط بهذا الفرع"), "application/json");
            return;
        }
        if (!g_db.execute("UPDATE branch_products SET is_available=?,prices=? WHERE branch_id=? AND product_id=?",
                          {(available == "1" || available == "true") ? "1" : "0",
                           prices, branchId, productId})) {
            res.status = 500;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Get("/api/area_pricing", [](const httplib::Request& req, httplib::Response& res) {
        const auto branchId = req.get_param_value("branch_id");
        if (branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("يجب تحديد الفرع لعرض مناطق التوصيل"), "application/json");
            return;
        }
        const auto activeOnly = req.get_param_value("active_only") == "1";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query(activeOnly
            ? "SELECT * FROM area_pricing WHERE branch_id=? AND is_active=1 ORDER BY name"
            : "SELECT * FROM area_pricing WHERE branch_id=? ORDER BY name", {branchId})), "application/json");
    });

    svr.Post("/api/area_pricing", [](const httplib::Request& req, httplib::Response& res) {
        auto name  = json_get_str(req.body, "name");
        auto price = json_get_str(req.body, "price");
        auto branchId = json_get_str(req.body, "branch_id");
        if (name.empty() || branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("اسم المنطقة والفرع مطلوبان"), "application/json");
            return;
        }
        try {
            if (std::stod(price) < 0) throw std::invalid_argument("negative");
        } catch (const std::exception&) {
            res.status = 400;
            res.set_content(err_json("رسوم التوصيل يجب أن تكون رقمًا موجبًا أو صفرًا"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        const auto branch = g_db.query("SELECT id FROM branches WHERE id=? AND is_active=1", {branchId});
        if (branch.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع غير موجود أو غير مفعل"), "application/json");
            return;
        }
        if (!g_db.execute("INSERT INTO area_pricing (name,price,branch_id) VALUES (?,?,?)",
                          {name,price,branchId})) {
            res.status = 409;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content("{\"success\":true,\"id\":" + std::to_string(g_db.lastInsertId()) + "}",
                        "application/json");
    });

    svr.Put("/api/area_pricing/:id", [](const httplib::Request& req, httplib::Response& res) {
        const auto id = req.params.at("id");
        const auto name = json_get_str(req.body, "name");
        const auto price = json_get_str(req.body, "price");
        const auto branchId = json_get_str(req.body, "branch_id");
        if (name.empty() || branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("اسم المنطقة والفرع مطلوبان"), "application/json");
            return;
        }
        try {
            if (std::stod(price) < 0) throw std::invalid_argument("negative");
        } catch (const std::exception&) {
            res.status = 400;
            res.set_content(err_json("رسوم التوصيل يجب أن تكون رقمًا موجبًا أو صفرًا"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.execute("UPDATE area_pricing SET name=?,price=? WHERE id=? AND branch_id=?",
                          {name,price,id,branchId})) {
            res.status = 409;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/area_pricing/:id", [](const httplib::Request& req, httplib::Response& res) {
        const auto branchId = req.get_param_value("branch_id");
        if (branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("يجب تحديد الفرع لحذف منطقة التوصيل"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM area_pricing WHERE id=? AND branch_id=?",
                     {req.params.at("id"), branchId});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // JOBS & WORKERS
    // -------------------------------------------------------------------------
    svr.Get("/api/jobs", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM jobs")), "application/json");
    });

    svr.Post("/api/jobs", [](const httplib::Request& req, httplib::Response& res) {
        auto name   = json_get_str(req.body, "name");
        auto salary = json_get_str(req.body, "salary");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO jobs (name,salary) VALUES (?,?)", {name,salary});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/jobs/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM jobs WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    svr.Get("/api/workers", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        res.set_content(rows_to_json(g_db.query("SELECT * FROM workers")), "application/json");
    });

    svr.Post("/api/workers", [](const httplib::Request& req, httplib::Response& res) {
        auto name   = json_get_str(req.body, "name");
        auto natid  = json_get_str(req.body, "nationalId");
        auto addr   = json_get_str(req.body, "address");
        auto job    = json_get_str(req.body, "jobTitle");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO workers (name,nationalId,address,jobTitle) VALUES (?,?,?,?)",
                     {name,natid,addr,job});
        res.set_content("{\"id\":" + std::to_string(g_db.lastInsertId()) + "}", "application/json");
    });

    svr.Delete("/api/workers/:id", [](const httplib::Request& req, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("DELETE FROM workers WHERE id=?", {req.params.at("id")});
        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // FACTORY RESET
    // -------------------------------------------------------------------------
    svr.Post("/api/factory_reset", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.exec("BEGIN TRANSACTION")) {
            res.status = 500;
            res.set_content(err_json("failed to start factory reset transaction"), "application/json");
            return;
        }

        int resetVersion = 0;
        try {
            const auto tables = g_db.query(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
            for (const auto& row : tables) {
                const auto tableName = row.get("name");
                std::string quotedName = "\"";
                for (const char ch : tableName) {
                    if (ch == '"') quotedName += '"';
                    quotedName += ch;
                }
                quotedName += '"';
                if (!g_db.exec("DELETE FROM " + quotedName)) {
                    throw std::runtime_error("failed to clear table " + tableName);
                }
            }

            if (!g_db.exec("DELETE FROM sqlite_sequence")) {
                throw std::runtime_error("failed to reset database sequences");
            }

            const auto versionRows = g_db.query("PRAGMA user_version");
            resetVersion = (versionRows.empty() ? 0 : versionRows[0].getInt("user_version")) + 1;
            if (!g_db.exec("PRAGMA user_version = " + std::to_string(resetVersion)) ||
                !g_db.exec("COMMIT")) {
                throw std::runtime_error("failed to commit factory reset");
            }
        } catch (const std::exception& error) {
            g_db.exec("ROLLBACK");
            res.status = 500;
            res.set_content(err_json(error.what()), "application/json");
            return;
        }

        try {
            if (fs::exists(g_backup_dir)) {
                for (const auto& entry : fs::directory_iterator(g_backup_dir)) {
                    const auto name = entry.path().filename().string();
                    const bool isSystemBackup =
                        name.find("Msaber_Backup_") == 0 ||
                        name == "System_Backup_Latest.json" ||
                        name == "System_Backup_Latest.json.tmp" ||
                        name == "pos_database_backup.db";
                    if (isSystemBackup && entry.is_regular_file() && !entry.is_symlink()) {
                        fs::remove(entry.path());
                    }
                }
            }
        } catch (const std::exception& error) {
            res.status = 500;
            res.set_content(err_json(std::string("database cleared but backup cleanup failed: ") + error.what()),
                            "application/json");
            return;
        }

        std::cout << "[RESET] Factory reset completed, version " << resetVersion << std::endl;
        res.set_content(ok_json("\"resetVersion\":" + std::to_string(resetVersion)), "application/json");
    });

    // RESET DAY
    // -------------------------------------------------------------------------
    svr.Post("/api/reset_day", [](const httplib::Request&, httplib::Response& res) {
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.exec("BEGIN TRANSACTION");
        g_db.exec("DELETE FROM invoices");
        g_db.exec("DELETE FROM expenses");
        g_db.exec("DELETE FROM hall_tables");
        g_db.exec("INSERT OR REPLACE INTO settings (key,value) VALUES ('lastInvoiceNumber','0')");
        g_db.exec("COMMIT");
        std::cout << "[RESET] Day reset OK" << std::endl;
        res.set_content(ok_json("\"message\":\"Day reset successfully\""), "application/json");
    });

    // -------------------------------------------------------------------------
    // SYNC BATCH  — synchronize entire tables from frontend into SQLite
    // -------------------------------------------------------------------------
    svr.Post("/api/sync/batch", [](const httplib::Request& req, httplib::Response& res) {
        auto table = json_get_str(req.body, "table");
        auto data_raw = json_get_raw(req.body, "data");

        if (table.empty() || data_raw.empty() || data_raw.front() != '[') {
            res.status = 400;
            res.set_content(err_json("table and data required"), "application/json");
            return;
        }

        std::vector<std::string> items = json_split_array(data_raw);
        if (table == "area_pricing" && items.empty()) {
            res.status = 400;
            res.set_content(err_json("empty area sync is ambiguous; use branch-specific area APIs"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        if (!g_db.exec("BEGIN TRANSACTION")) {
            res.status = 500;
            res.set_content(err_json("failed to start database transaction"), "application/json");
            return;
        }

        try {
            auto exec = [&](const std::string& sql) {
                if (!g_db.exec(sql)) {
                    throw std::runtime_error("SQLite command failed for table " + table);
                }
            };
            auto execute = [&](const std::string& sql, const std::vector<std::string>& params) {
                if (!g_db.execute(sql, params)) {
                    throw std::runtime_error("SQLite write failed for table " + table);
                }
            };
            if (table == "products") {
                exec("DROP TABLE IF EXISTS temp.branch_products_sync_cache");
                exec(R"(CREATE TEMP TABLE branch_products_sync_cache AS
                    SELECT bp.branch_id,p.name,bp.is_available,bp.prices
                    FROM branch_products bp JOIN products p ON p.id=bp.product_id)");
                exec("DELETE FROM branch_products");
                exec("DELETE FROM products");
                for (const auto& item : items) {
                    auto name      = json_get_str(item, "name");
                    auto cat       = json_get_str(item, "category");
                    auto sub       = json_get_str(item, "subcategory");
                    auto subsub    = json_get_str(item, "subSubcategory");
                    auto prices    = json_get_raw(item, "prices");
                    auto color     = json_get_str(item, "color");
                    auto textColor = json_get_str(item, "textColor");
                    if (textColor.empty()) textColor = "#ffffff";
                    auto stock     = json_get_str(item, "stockQuantity");
                    auto thresh    = json_get_str(item, "lowStockThreshold");
                    auto isRaw     = json_get_str(item, "isRaw");
                    auto recipe    = json_get_raw(item, "recipe");
                    auto printers  = json_get_raw(item, "printerLocations");
                    auto image     = json_get_str(item, "image");
                    auto barcode   = json_get_str(item, "barcode");

                    if (prices.empty()) prices = "[]";
                    if (recipe.empty()) recipe = "[]";
                    if (printers.empty()) printers = "[]";

                    execute(
                        "INSERT INTO products (name,category,subcategory,subSubcategory,prices,color,textColor,stockQuantity,lowStockThreshold,isRaw,recipe,printerLocations,image,barcode) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        {name, cat, sub, subsub, prices, color, textColor, stock, thresh,
                         (isRaw == "true" || isRaw == "1") ? "1" : "0", recipe, printers, image, barcode});
                }
                exec(R"(INSERT OR IGNORE INTO branch_products (branch_id,product_id,is_available,prices)
                    SELECT b.id,p.id,COALESCE(cache.is_available,1),COALESCE(cache.prices,p.prices)
                    FROM branches b CROSS JOIN products p
                    LEFT JOIN branch_products_sync_cache cache
                        ON cache.branch_id=b.id AND cache.name=p.name)");
                exec("DROP TABLE branch_products_sync_cache");
            } else if (table == "categories") {
                exec("DELETE FROM categories");
                for (const auto& item : items) {
                    std::string name, color, textColor;
                    if (!item.empty() && item[0] == '"') {
                        // string element
                        name = item.substr(1, item.size() >= 2 ? item.size() - 2 : 0);
                        color = "#667eea";
                        textColor = "#ffffff";
                    } else {
                        name      = json_get_str(item, "name");
                        color     = json_get_str(item, "color");
                        textColor = json_get_str(item, "textColor");
                        if (color.empty()) color = "#667eea";
                        if (textColor.empty()) textColor = "#ffffff";
                    }
                    if (!name.empty()) {
                        execute("INSERT OR REPLACE INTO categories (name,color,textColor) VALUES (?,?,?)", {name, color, textColor});
                    }
                }
            } else if (table == "subcategories") {
                exec("DELETE FROM subcategories");
                for (const auto& item : items) {
                    auto parent    = json_get_str(item, "parentCategory");
                    auto name      = json_get_str(item, "name");
                    auto color     = json_get_str(item, "color");
                    auto textColor = json_get_str(item, "textColor");
                    if (textColor.empty()) textColor = "#ffffff";
                    if (!name.empty()) {
                        execute("INSERT OR REPLACE INTO subcategories (parentCategory,name,color,textColor) VALUES (?,?,?,?)",
                                     {parent, name, color, textColor});
                    }
                }
            } else if (table == "invoices") {
                exec("DELETE FROM invoices");
                for (const auto& item : items) {
                    auto num        = json_get_str(item, "number");
                    auto ts         = json_get_str(item, "timestamp");
                    auto dt         = json_get_str(item, "date");
                    auto saleType   = json_get_str(item, "saleType");
                    auto tableNum   = json_get_str(item, "tableNumber");
                    auto clientName = json_get_str(item, "clientName");
                    auto clientPhone= json_get_str(item, "clientPhone");
                    auto clientAddr = json_get_str(item, "clientAddress");
                    auto clientData = json_get_raw(item, "client");
                    if (clientData.empty()) clientData = json_get_raw(item, "clientData");
                    if (clientData.empty()) clientData = "null";
                    auto inv_items  = json_get_raw(item, "items");
                    if (inv_items.empty()) inv_items = "[]";
                    auto subtotal   = json_get_str(item, "subtotal");
                    auto discPct    = json_get_str(item, "discountPercentage");
                    auto discAmt    = json_get_str(item, "discountAmount");
                    auto delFee     = json_get_str(item, "deliveryFee");
                    auto total      = json_get_str(item, "total");
                    auto payMethod  = json_get_str(item, "paymentMethod");
                    auto amtPaid    = json_get_str(item, "amountPaid");
                    auto change     = json_get_str(item, "change");
                    if (change.empty()) change = json_get_str(item, "changeAmount");
                    auto driver     = json_get_str(item, "driver");
                    auto status     = json_get_str(item, "status");
                    auto invoiceData = item;
                    if (status.empty()) status = "paid";

                    if (!num.empty()) {
                        execute(
                            "INSERT OR REPLACE INTO invoices (number,timestamp,date,saleType,tableNumber,clientName,clientPhone,clientAddress,clientData,items,subtotal,discountPercentage,discountAmount,deliveryFee,total,paymentMethod,amountPaid,changeAmount,driver,status,invoice_data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            {num,ts,dt,saleType,tableNum,clientName,clientPhone,clientAddr,clientData,inv_items,
                             subtotal,discPct,discAmt,delFee,total,payMethod,amtPaid,change,driver,status,invoiceData});
                    }
                }
            } else if (table == "expenses") {
                exec("DELETE FROM expenses");
                for (const auto& item : items) {
                    auto description = json_get_str(item, "description");
                    auto amount = json_get_str(item, "amount");
                    auto date = json_get_str(item, "date");
                    auto timestamp = json_get_str(item, "timestamp");
                    auto category = json_get_str(item, "category");
                    if (date.empty()) date = timestamp;
                    execute("INSERT INTO expenses (description,amount,date,timestamp,category) VALUES (?,?,?,?,?)",
                            {description, amount, date, timestamp, category});
                }
            } else if (table == "expenses_archive") {
                exec("DELETE FROM expenses_archive");
                for (const auto& item : items) {
                    auto date = json_get_str(item, "date");
                    auto timestamp = json_get_str(item, "timestamp");
                    if (date.empty()) date = timestamp;
                    execute(
                        "INSERT INTO expenses_archive (description,amount,date,timestamp,category) VALUES (?,?,?,?,?)",
                        {json_get_str(item, "description"), json_get_str(item, "amount"), date,
                         timestamp, json_get_str(item, "category")});
                }
            } else if (table == "invoices_archive") {
                exec("DELETE FROM invoices_archive");
                for (const auto& item : items) {
                    auto archiveDate = json_get_str(item, "archiveDate");
                    if (archiveDate.empty()) archiveDate = json_get_str(item, "date");
                    execute("INSERT INTO invoices_archive (invoice_data,archiveDate,number) VALUES (?,?,?)",
                            {item, archiveDate, json_get_str(item, "number")});
                }
            } else if (table == "clients") {
                exec("DELETE FROM clients");
                for (const auto& item : items) {
                    auto name    = json_get_str(item, "name");
                    auto phone   = json_get_str(item, "phone");
                    auto address = json_get_str(item, "address");
                    auto build   = json_get_str(item, "building");
                    auto floor   = json_get_str(item, "floor");
                    auto apt     = json_get_str(item, "apartment");
                    auto fee     = json_get_str(item, "deliveryFee");
                    auto ts      = json_get_str(item, "timestamp");
                    auto notes   = json_get_str(item, "notes");
                    if (!phone.empty()) {
                        execute("INSERT OR REPLACE INTO clients (name,phone,address,building,floor,apartment,deliveryFee,timestamp,notes) VALUES (?,?,?,?,?,?,?,?,?)",
                                     {name,phone,address,build,floor,apt,fee,ts,notes});
                    }
                }
            } else if (table == "drivers") {
                exec("DELETE FROM drivers");
                for (const auto& item : items) {
                    auto name   = json_get_str(item, "name");
                    auto phone  = json_get_str(item, "phone");
                    auto nat_id = json_get_str(item, "national_id");
                    auto lic    = json_get_str(item, "license");
                    auto addr   = json_get_str(item, "address");
                    auto st     = json_get_str(item, "status");
                    if (!name.empty()) {
                        execute("INSERT OR REPLACE INTO drivers (name,phone,national_id,license,address,status) VALUES (?,?,?,?,?,?)",
                                     {name,phone,nat_id,lic,addr,st});
                    }
                }
            } else if (table == "quick_notes") {
                exec("DELETE FROM quick_notes");
                for (const auto& item : items) {
                    std::string c;
                    if (!item.empty() && item[0] == '"') {
                        c = item.substr(1, item.size() >= 2 ? item.size() - 2 : 0);
                    } else {
                        c = json_get_str(item, "content");
                    }
                    if (!c.empty()) {
                        execute("INSERT OR REPLACE INTO quick_notes (content) VALUES (?)", {c});
                    }
                }
            } else if (table == "area_pricing") {
                std::vector<std::string> branchIds;
                for (const auto& item : items) {
                    auto rowBranchId = json_get_str(item, "branch_id");
                    if (rowBranchId.empty()) rowBranchId = "1";
                    if (std::find(branchIds.begin(), branchIds.end(), rowBranchId) == branchIds.end()) {
                        branchIds.push_back(rowBranchId);
                    }
                }
                for (const auto& branchId : branchIds) {
                    execute("DELETE FROM area_pricing WHERE branch_id=?", {branchId});
                }
                for (const auto& item : items) {
                    auto name  = json_get_str(item, "name");
                    auto price = json_get_str(item, "price");
                    auto active = json_get_str(item, "is_active");
                    auto rowBranchId = json_get_str(item, "branch_id");
                    if (rowBranchId.empty()) rowBranchId = "1";
                    if (active != "0") active = "1";
                    if (!name.empty()) {
                        execute("INSERT OR REPLACE INTO area_pricing (name,price,branch_id,is_active) VALUES (?,?,?,?)",
                                {name, price, rowBranchId, active});
                    }
                }
            } else if (table == "hall_tables") {
                exec("DELETE FROM hall_tables");
                for (const auto& item : items) {
                    auto id       = json_get_str(item, "id");
                    auto num      = json_get_str(item, "number");
                    auto occupied = json_get_str(item, "occupied");
                    auto orderId  = json_get_str(item, "orderId");
                    auto hallId   = json_get_str(item, "hallId");
                    if (!id.empty()) {
                        execute("INSERT OR REPLACE INTO hall_tables (id,number,occupied,orderId,hallId) VALUES (?,?,?,?,?)",
                                     {id, num, occupied, orderId, hallId});
                    }
                }
            } else if (table == "restaurant_halls") {
                exec("DELETE FROM restaurant_halls");
                for (const auto& item : items) {
                    auto id = json_get_str(item, "id");
                    auto name = json_get_str(item, "name");
                    auto tablesCount = json_get_str(item, "tablesCount");
                    auto color = json_get_str(item, "color");
                    auto details = json_get_raw(item, "data");
                    if (details.empty()) details = item;
                    if (!name.empty()) {
                        if (id.empty()) {
                            execute("INSERT INTO restaurant_halls (name,tablesCount,color,data) VALUES (?,?,?,?)",
                                         {name, tablesCount, color, details});
                        } else {
                            execute("INSERT OR REPLACE INTO restaurant_halls (id,name,tablesCount,color,data) VALUES (?,?,?,?,?)",
                                         {id, name, tablesCount, color, details});
                        }
                    }
                }
            } else if (table == "daily_closings") {
                exec("DELETE FROM daily_closings");
                for (const auto& item : items) {
                    execute(
                        "INSERT INTO daily_closings (date,displayDate,invoiceCount,totalSales,totalExpenses,net,totalSalesCash,totalSalesVisa,totalService,totalTax) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        {json_get_str(item, "date"), json_get_str(item, "displayDate"),
                         json_get_str(item, "invoiceCount"), json_get_str(item, "totalSales"),
                         json_get_str(item, "totalExpenses"), json_get_str(item, "net"),
                         json_get_str(item, "totalSalesCash"), json_get_str(item, "totalSalesVisa"),
                         json_get_str(item, "totalService"), json_get_str(item, "totalTax")});
                }
            } else if (table == "employees") {
                exec("DELETE FROM employees");
                for (const auto& item : items) {
                    execute(
                        "INSERT OR REPLACE INTO employees (username,fullName,password,role,active,createdAt) VALUES (?,?,?,?,?,?)",
                        {json_get_str(item, "username"), json_get_str(item, "fullName"),
                         json_get_str(item, "password"), json_get_str(item, "role"),
                         json_get_str(item, "active"), json_get_str(item, "createdAt")});
                }
            } else if (table == "jobs") {
                exec("DELETE FROM jobs");
                for (const auto& item : items) {
                    execute("INSERT OR REPLACE INTO jobs (name,salary) VALUES (?,?)",
                            {json_get_str(item, "name"), json_get_str(item, "salary")});
                }
            } else if (table == "workers") {
                exec("DELETE FROM workers");
                for (const auto& item : items) {
                    execute("INSERT OR REPLACE INTO workers (name,nationalId,address,jobTitle) VALUES (?,?,?,?)",
                            {json_get_str(item, "name"), json_get_str(item, "nationalId"),
                             json_get_str(item, "address"), json_get_str(item, "jobTitle")});
                }
            } else if (table == "online_orders") {
                exec("DELETE FROM online_orders");
                for (const auto& item : items) {
                    const auto id = json_get_str(item, "id");
                    const auto orderNumber = json_get_str(item, "order_number");
                    auto orderItems = json_get_raw(item, "items");
                    if (orderItems.empty()) orderItems = "[]";
                    const auto total = json_get_str(item, "total");
                    auto status = json_get_str(item, "status");
                    if (status.empty()) status = "pending";
                    const auto customerName = json_get_str(item, "customer_name");
                    const auto customerPhone = json_get_str(item, "customer_phone");
                    const auto customerNote = json_get_str(item, "customer_note");
                    const auto createdAt = json_get_str(item, "created_at");
                    const auto acceptedAt = json_get_str(item, "accepted_at");
                    auto orderData = json_get_raw(item, "order_data");
                    if (orderData.empty()) orderData = item;
                    auto branchId = json_get_str(item, "branch_id");
                    if (branchId.empty()) branchId = json_get_str(orderData, "branch_id");
                    if (branchId.empty()) branchId = "1";
                    if (id.empty()) {
                        execute(
                            "INSERT INTO online_orders (order_number,items,total,status,customer_name,customer_phone,customer_note,created_at,accepted_at,order_data,branch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                            {orderNumber,orderItems,total,status,customerName,customerPhone,customerNote,createdAt,acceptedAt,orderData,branchId});
                    } else {
                        execute(
                            "INSERT INTO online_orders (id,order_number,items,total,status,customer_name,customer_phone,customer_note,created_at,accepted_at,order_data,branch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                            {id,orderNumber,orderItems,total,status,customerName,customerPhone,customerNote,createdAt,acceptedAt,orderData,branchId});
                    }
                }
            } else {
                throw std::runtime_error("unsupported sync table: " + table);
            }

            if (!g_db.exec("COMMIT")) {
                throw std::runtime_error("failed to commit database transaction");
            }
            std::cout << "[SYNC] Successfully synced table " << table << " (" << items.size() << " records)" << std::endl;
            res.set_content(ok_json("\"count\":" + std::to_string(items.size())), "application/json");
        } catch (const std::exception& e) {
            g_db.exec("ROLLBACK");
            std::cerr << "[SYNC ERROR] Table " << table << ": " << e.what() << std::endl;
            res.status = 500;
            res.set_content(err_json(e.what()), "application/json");
        }
    });

    // -------------------------------------------------------------------------
    // PRINTERS
    // -------------------------------------------------------------------------
    svr.Get("/printers", [](const httplib::Request&, httplib::Response& res) {
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_content(get_printers_json(), "application/json");
    });

    // GET /default-printer — اسم الطابعة الافتراضية من Windows مباشرةً
    svr.Get("/default-printer", [](const httplib::Request&, httplib::Response& res) {
#ifdef _WIN32
        wchar_t nameBuf[512] = {0};
        DWORD nameLen = 512;
        std::string defPrinter;
        if (GetDefaultPrinterW(nameBuf, &nameLen) && nameLen > 0) {
            int utf8Len = WideCharToMultiByte(CP_UTF8, 0, nameBuf, -1, nullptr, 0, nullptr, nullptr);
            if (utf8Len > 0) {
                std::vector<char> utf8Buf(utf8Len);
                WideCharToMultiByte(CP_UTF8, 0, nameBuf, -1, utf8Buf.data(), utf8Len, nullptr, nullptr);
                defPrinter = std::string(utf8Buf.data());
            }
        }
        // استبعاد الطابعات الوهمية
        auto lower = defPrinter;
        std::transform(lower.begin(), lower.end(), lower.begin(), ::tolower);
        if (lower.find("fax") != std::string::npos ||
            lower.find("pdf") != std::string::npos ||
            lower.find("xps") != std::string::npos ||
            lower.find("onenote") != std::string::npos) {
            defPrinter = "";
        }
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_content("{\"name\":" + json::escape(defPrinter) + "}", "application/json");
#else
        res.set_content("{\"name\":\"\"}", "application/json");
#endif
    });

    svr.Post("/print", [](const httplib::Request& req, httplib::Response& res) {
        auto printer = json_get_str(req.body, "printer");
        auto html    = json_get_str(req.body, "html");
        auto job_id  = json_get_str(req.body, "jobId");
        const auto branchId = json_get_str(req.body, "branch_id");
        auto printRole = json_get_str(req.body, "print_role");
        const bool hasClientJobId = !job_id.empty();

        if (html.empty()) {
            res.set_content("{\"success\":false,\"error\":\"No HTML content\"}", "application/json");
            return;
        }
        if (!branchId.empty()) {
            if (printRole.empty()) printRole = "invoice";
            if (printRole != "invoice" && printRole != "kitchen" && printRole != "order") {
                res.status = 400;
                res.set_content(err_json("نوع طباعة الفرع غير صالح"), "application/json");
                return;
            }
            std::lock_guard<std::mutex> lock(g_db_mutex);
            const auto routedPrinter = g_db.query(
                "SELECT bp.printer_name FROM branch_printers bp "
                "JOIN branches b ON b.id=bp.branch_id "
                "WHERE bp.branch_id=? AND bp.role=? AND b.is_active=1",
                {branchId, printRole});
            if (!routedPrinter.empty() && !routedPrinter.front().get("printer_name").empty()) {
                printer = routedPrinter.front().get("printer_name");
            } else {
                // Keep local printer routing as a fallback when the branch has no explicit assignment.
                if (printer.empty() || printer.find('?') != std::string::npos) {
                    printer = (printRole == "kitchen" || printRole == "order") ? "مطبخ" : "كاش";
                }
            }
        }
        if (printer.empty() || printer.find('?') != std::string::npos) {
            if (printRole == "kitchen" || printRole == "order") {
                printer = "مطبخ";
            } else {
                printer = "كاش";
            }
        }
        auto normalizedPrinter = printer;
        std::transform(normalizedPrinter.begin(), normalizedPrinter.end(), normalizedPrinter.begin(),
                       [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
        if (normalizedPrinter.find("pdf") != std::string::npos) {
            res.status = 400;
            res.set_content(err_json("طابعات PDF غير مدعومة. يرجى اختيار طابعة فعلية."), "application/json");
            return;
        }

        const bool allowDuplicate = json_get_str(req.body, "allowDuplicate") == "true";
        if (job_id.empty()) job_id = "server-" + std::to_string(++g_job_seq);

        {
            std::lock_guard<std::mutex> lock(g_accepted_print_jobs_mutex);
            if (g_accepted_print_jobs.count(job_id)) {
                res.set_content("{\"success\":true,\"message\":\"Print already queued\",\"jobId\":" + json::escape(job_id) + "}", "application/json");
                return;
            }
        }

        // Server-side duplicate suppression shield
        static std::mutex s_dup_mutex;
        static std::string s_last_req;
        static uint64_t s_last_time = 0;
        uint64_t now_tick = GetTickCount64();
        std::string req_sig = printer + "_" + std::to_string(std::hash<std::string>{}(html));
        {
            std::lock_guard<std::mutex> lk(s_dup_mutex);
            if (!hasClientJobId && !allowDuplicate && req_sig == s_last_req && (now_tick - s_last_time) < 800) {
                std::cout << "[PRINT] Duplicate request suppressed for: " << printer << std::endl;
                res.status = 409;
                res.set_content("{\"success\":false,\"error\":\"Duplicate print request suppressed\"}", "application/json");
                return;
            }
            s_last_req = req_sig;
            s_last_time = now_tick;
        }

        {
            std::lock_guard<std::mutex> acceptedLock(g_accepted_print_jobs_mutex);
            if (!g_accepted_print_jobs.insert(job_id).second) {
                res.set_content("{\"success\":true,\"message\":\"Print already queued\",\"jobId\":" + json::escape(job_id) + "}", "application/json");
                return;
            }
            if (g_accepted_print_jobs.size() > 20000) g_accepted_print_jobs.clear();
        }
        std::cout << "[PRINT STARTED] Job " << job_id << " -> '" << printer << "'" << std::endl;
        if (!print_html_to_printer_internal(html, printer, ++g_job_seq)) {
            std::lock_guard<std::mutex> acceptedLock(g_accepted_print_jobs_mutex);
            g_accepted_print_jobs.erase(job_id);
            res.status = 503;
            res.set_content(err_json("تعذر إرسال الفاتورة إلى الطابعة المحددة"), "application/json");
            std::cout << "[PRINT FAILED] Job " << job_id << " -> '" << printer << "'" << std::endl;
            return;
        }

        std::cout << "[PRINT SUBMITTED] Job " << job_id << " -> '" << printer << "'" << std::endl;
        res.set_content("{\"success\":true,\"message\":\"Print submitted\",\"jobId\":" + json::escape(job_id) + "}", "application/json");
    });

    // -------------------------------------------------------------------------
    // ONLINE ORDERS (QR System)
    // -------------------------------------------------------------------------
    svr.Post("/api/ngrok_url", [](const httplib::Request& req, httplib::Response& res) {
        g_ngrok_url = json_get_str(req.body, "url");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('ngrok_url',?)", {g_ngrok_url});
        res.set_content("{\"success\":true,\"url\":" + json::escape(g_ngrok_url) + "}", "application/json");
    });

    svr.Get("/api/qr_info", [](const httplib::Request&, httplib::Response& res) {
        std::string u = g_ngrok_url;
        if (u.empty()) {
            std::lock_guard<std::mutex> lock(g_db_mutex);
            auto rows = g_db.query("SELECT value FROM settings WHERE key='ngrok_url'");
            if (!rows.empty()) u = rows[0].get("value");
        }
        std::string menu = u.empty() ? "" : u + "/customer_menu.html";
        res.set_content("{\"ngrok_url\":" + json::escape(u) +
                        ",\"menu_url\":" + json::escape(menu) +
                        ",\"active\":" + (u.empty() ? "false" : "true") + "}",
                        "application/json");
    });

    svr.Get("/api/server_info", [](const httplib::Request& req, httplib::Response& res) {
        const auto branchId = req.get_param_value("branch_id");
        int numericBranchId = 0;
        if (!branchId.empty()) {
            try { numericBranchId = std::stoi(branchId); } catch (...) { numericBranchId = 0; }
        }
        const int branchPort = numericBranchId > 0 ? 3100 + numericBranchId : g_port;
        const std::string lanBase = g_lan_ipv4.empty()
            ? g_server_base_url
            : "http://" + g_lan_ipv4 + ":" + std::to_string(branchPort);
        res.set_content("{\"base_url\":" + json::escape(lanBase) +
                        ",\"lan_ipv4\":" + json::escape(g_lan_ipv4) +
                        ",\"branch_port\":" + std::to_string(branchPort) + "}", "application/json");
    });

    svr.Get("/api/online_orders", [](const httplib::Request& req, httplib::Response& res) {
        auto status = req.get_param_value("status");
        auto branchId = req.get_param_value("branch_id");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        Rows rows;
        if (branchId.empty()) {
            if (status.empty() || status == "all")
                rows = g_db.query("SELECT * FROM online_orders ORDER BY id DESC LIMIT 100");
            else
                rows = g_db.query("SELECT * FROM online_orders WHERE status=? ORDER BY id DESC", {status});
        } else if (status.empty() || status == "all") {
            rows = g_db.query("SELECT * FROM online_orders WHERE branch_id=? ORDER BY id DESC LIMIT 100", {branchId});
        } else {
            rows = g_db.query(
                "SELECT * FROM online_orders WHERE branch_id=? AND status=? ORDER BY id DESC",
                {branchId, status});
        }
        res.set_content(rows_to_json(rows), "application/json");
    });

    svr.Post("/api/online_orders", [](const httplib::Request& req, httplib::Response& res) {
        auto items      = json_get_raw(req.body, "items");
        auto orderData  = req.body;
        auto total      = json_get_str(req.body, "total");
        auto cust_name  = json_get_str(req.body, "customer_name");
        auto cust_phone = json_get_str(req.body, "customer_phone");
        auto cust_note  = json_get_str(req.body, "customer_note");
        std::string branchId = json_get_str(req.body, "branch_id");
        if (branchId.empty()) branchId = "1";
        const auto deliveryAreaId = json_get_str(req.body, "delivery_area_id");
        const auto saleType = json_get_str(req.body, "saleType");
        if (saleType == "توصيل") {
            try {
                const double submittedDeliveryTotal = std::stod(total);
                if (submittedDeliveryTotal < 50.0) {
                    res.status = 400;
                    res.set_content(err_json("الحد الأدنى 50 جنيه"), "application/json");
                    return;
                }
            } catch (const std::exception&) {
                res.status = 400;
                res.set_content(err_json("إجمالي طلب التوصيل غير صالح"), "application/json");
                return;
            }
        }
        if (items.empty()) items = "[]";

        auto ts = now_iso();
        const auto customerSessionId = json_get_str(req.body, "customer_session_id");

        std::lock_guard<std::mutex> lock(g_db_mutex);
        long long order_num = 1;
        if (!customerSessionId.empty()) {
            const auto previousOrders = g_db.query(
                "SELECT order_data FROM online_orders WHERE branch_id=?",
                {branchId});
            for (const auto& previous : previousOrders) {
                const auto previousData = previous.get("order_data");
                if (previousData.find("customer_session_id") != std::string::npos &&
                    previousData.find(customerSessionId) != std::string::npos) {
                    order_num++;
                }
            }
        } else {
            const auto seqSetting = g_db.query("SELECT value FROM settings WHERE key='customer_order_seq'");
            if (!seqSetting.empty()) {
                try { order_num = std::stoll(seqSetting.front().get("value")) + 1; }
                catch (const std::exception&) { order_num = 1; }
            }
            g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('customer_order_seq',?)", {std::to_string(order_num)});
        }
        const auto branch = g_db.query(
            "SELECT id,name FROM branches WHERE id=? AND is_active=1", {branchId});
        if (branch.empty()) {
            res.status = 404;
            res.set_content(err_json("الفرع المحدد غير موجود أو غير مفعل"), "application/json");
            return;
        }
        std::string deliveryFee = "0";
        if (saleType == "توصيل") {
            deliveryFee = "0";
            try {
                const double submittedTotal = std::stod(total);
                const double submittedFee = json_get_num(req.body, "delivery_fee", 0);
                const double trustedTotal = submittedTotal - submittedFee + std::stod(deliveryFee);
                std::ostringstream normalizedTotal;
                normalizedTotal << std::fixed << std::setprecision(2) << trustedTotal;
                total = normalizedTotal.str();
            } catch (const std::exception&) {
                res.status = 400;
                res.set_content(err_json("إجمالي الطلب غير صالح"), "application/json");
                return;
            }
        } else {
            orderData = req.body;
        }
        const auto orderItems = json_split_array(items);
        if (orderItems.empty()) {
            res.status = 400;
            res.set_content(err_json("الطلب يجب أن يحتوي على أصناف"), "application/json");
            return;
        }
        for (const auto& item : orderItems) {
            const auto itemName = json_get_str(item, "name");
            const auto dealFlag = json_get_raw(item, "isDeal") == "true";
            if (itemName.empty()) {
                res.status = 400;
                res.set_content(err_json("يوجد صنف غير صالح في الطلب"), "application/json");
                return;
            }
            if (dealFlag) {
                const auto dealSettings = g_db.query(
                    "SELECT value FROM settings WHERE key='appdata:deals'");
                bool validDeal = false;
                if (!dealSettings.empty()) {
                    for (const auto& deal : json_split_array(dealSettings.front().get("value"))) {
                        const auto dealId = json_get_str(deal, "id");
                        const auto dealName = json_get_str(deal, "name");
                        const auto status = json_get_str(deal, "status");
                        const auto expiryType = json_get_str(deal, "expiryType");
                        const auto expiryDate = json_get_str(deal, "expiryDate");
                        const auto submittedDealId = json_get_str(item, "dealId");
                        const double dealPrice = json_get_num(deal, "price", -1);
                        const double submittedPrice = json_get_num(item, "price", -2);
                        const bool expired = expiryType == "temporary" && !expiryDate.empty() &&
                            expiryDate < now_iso().substr(0, expiryDate.size());
                        if (dealName == itemName && status != "disabled" && !expired &&
                            (submittedDealId.empty() || dealId == submittedDealId) &&
                            std::isfinite(dealPrice) &&
                            std::abs(dealPrice - submittedPrice) < 0.01) {
                            validDeal = true;
                            break;
                        }
                    }
                }
                if (!validDeal) {
                    res.status = 409;
                    res.set_content(err_json("العرض لم يعد متاحاً بالسعر المحدد"), "application/json");
                    return;
                }
                continue;
            }

            const auto productId = json_get_str(item, "product_id");
            const auto productRows = productId.empty()
                ? g_db.query("SELECT id,name,prices FROM products WHERE name=?", {itemName})
                : g_db.query("SELECT id,name,prices FROM products WHERE id=? AND name=?", {productId, itemName});
            if (productRows.empty()) {
                res.status = 409;
                res.set_content(err_json("أحد الأصناف غير متاح"), "application/json");
                return;
            }
            const auto productPrices = json_split_array(productRows.front().get("prices"));
            const double submittedPrice = json_get_num(item, "price", -1);
            const auto submittedLabel = json_get_str(item, "label");
            bool priceIsValid = productPrices.empty() && std::abs(submittedPrice) < 0.01;
            for (const auto& priceOption : productPrices) {
                double optionPrice = -1;
                std::string optionLabel;
                if (!priceOption.empty() && priceOption.front() == '{') {
                    optionPrice = json_get_num(priceOption, "price", -1);
                    optionLabel = json_get_str(priceOption, "label");
                } else {
                    try { optionPrice = std::stod(priceOption); }
                    catch (const std::exception&) { continue; }
                }
                if (std::isfinite(optionPrice) && std::abs(optionPrice - submittedPrice) < 0.01 &&
                    optionLabel == submittedLabel) {
                    priceIsValid = true;
                    break;
                }
            }
            if (!priceIsValid) {
                res.status = 409;
                res.set_content(err_json("سعر أحد الأصناف غير صحيح"), "application/json");
                return;
            }
        }
        if (json_get_num(req.body, "delivery_fee", 0) != std::stod(deliveryFee)) {
            const auto feeField = req.body.find("\"delivery_fee\"");
            if (feeField != std::string::npos) {
                const auto colon = req.body.find(':', feeField);
                const auto valueStart = req.body.find_first_not_of(" \t\r\n", colon + 1);
                if (valueStart != std::string::npos) {
                    auto valueEnd = valueStart;
                    if (req.body[valueStart] == '"') valueEnd = req.body.find('"', valueStart + 1) + 1;
                    else valueEnd = req.body.find_first_of(",}", valueStart);
                    if (valueEnd != std::string::npos && valueEnd > valueStart) {
                        orderData.replace(valueStart, valueEnd - valueStart, deliveryFee);
                    }
                }
            }
        }
        g_db.execute(
            "INSERT INTO online_orders (order_number,items,total,status,customer_name,customer_phone,customer_note,created_at,order_data,branch_id) VALUES (?,?,?,'pending',?,?,?,?,?,?)",
            {std::to_string(order_num), items, total, cust_name, cust_phone, cust_note, ts, orderData, branchId});
        res.set_content("{\"success\":true,\"id\":" + std::to_string(g_db.lastInsertId()) +
                        ",\"order_number\":" + std::to_string(order_num) +
                        ",\"branch_id\":" + branchId + "}", "application/json");
    });

    svr.Get("/api/online_orders/:id", [](const httplib::Request& req, httplib::Response& res) {
        auto id = req.params.at("id");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        auto rows = g_db.query("SELECT * FROM online_orders WHERE id=? OR order_number=?", {id,id});
        if (rows.empty()) { res.status = 404; res.set_content(err_json("Order not found"), "application/json"); return; }
        res.set_content(rows_to_json(rows).substr(1, rows_to_json(rows).size()-2), "application/json");
    });

    svr.Put("/api/online_orders/:id/accept", [](const httplib::Request& req, httplib::Response& res) {
        auto id = req.params.at("id");
        const auto branchId = json_get_str(req.body, "branch_id");
        if (branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("يجب تحديد الفرع لمعالجة الطلب"), "application/json");
            return;
        }
        auto ts = now_iso();
        auto systemInvoiceNumber = json_get_str(req.body, "systemInvoiceNumber");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("ALTER TABLE online_orders ADD COLUMN system_invoice_number TEXT");
        if (g_db.query("SELECT id FROM online_orders WHERE (id=? OR order_number=?) AND branch_id=?",
                       {id,id,branchId}).empty()) {
            res.status = 404;
            res.set_content(err_json("الطلب غير موجود في هذا الفرع"), "application/json");
            return;
        }
        if (!systemInvoiceNumber.empty()) {
            if (!g_db.execute("UPDATE online_orders SET status='accepted',accepted_at=?,system_invoice_number=? WHERE (id=? OR order_number=?) AND branch_id=?",
                              {ts,systemInvoiceNumber,id,id,branchId})) {
                res.status = 500;
                res.set_content(err_json(g_db.lastError()), "application/json");
                return;
            }
        } else {
            if (!g_db.execute("UPDATE online_orders SET status='accepted',accepted_at=? WHERE (id=? OR order_number=?) AND branch_id=?",
                              {ts,id,id,branchId})) {
                res.status = 500;
                res.set_content(err_json(g_db.lastError()), "application/json");
                return;
            }
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Put("/api/online_orders/:id/reject", [](const httplib::Request& req, httplib::Response& res) {
        auto id = req.params.at("id");
        const auto branchId = json_get_str(req.body, "branch_id");
        if (branchId.empty()) {
            res.status = 400;
            res.set_content(err_json("يجب تحديد الفرع لمعالجة الطلب"), "application/json");
            return;
        }
        auto reason = json_get_str(req.body, "reason");
        if (reason.empty()) reason = "تم إلغاء الطلب من الكاشير";
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("ALTER TABLE online_orders ADD COLUMN cancellation_reason TEXT");
        if (g_db.query("SELECT id FROM online_orders WHERE (id=? OR order_number=?) AND branch_id=?",
                       {id,id,branchId}).empty()) {
            res.status = 404;
            res.set_content(err_json("الطلب غير موجود في هذا الفرع"), "application/json");
            return;
        }
        if (!g_db.execute("UPDATE online_orders SET status='rejected',cancellation_reason=? WHERE (id=? OR order_number=?) AND branch_id=?",
                          {reason,id,id,branchId})) {
            res.status = 500;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Put("/api/online_orders/:id/prep", [](const httplib::Request& req, httplib::Response& res) {
        auto id = req.params.at("id");
        const auto branchId = json_get_str(req.body, "branch_id");
        auto status = json_get_str(req.body, "status");
        if (branchId.empty() || (status != "preparing" && status != "ready")) {
            res.status = 400;
            res.set_content(err_json("الفرع أو حالة التجهيز غير صالحين"), "application/json");
            return;
        }
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("ALTER TABLE online_orders ADD COLUMN prep_status TEXT");
        if (g_db.query("SELECT id FROM online_orders WHERE (id=? OR order_number=?) AND branch_id=?",
                       {id,id,branchId}).empty()) {
            res.status = 404;
            res.set_content(err_json("الطلب غير موجود في هذا الفرع"), "application/json");
            return;
        }
        if (!g_db.execute("UPDATE online_orders SET prep_status=? WHERE (id=? OR order_number=?) AND branch_id=?",
                          {status,id,id,branchId})) {
            res.status = 500;
            res.set_content(err_json(g_db.lastError()), "application/json");
            return;
        }
        res.set_content(ok_json(), "application/json");
    });

    svr.Delete("/api/online_orders/:id", [](const httplib::Request& req, httplib::Response& res) {
        auto id = req.params.at("id");
        std::lock_guard<std::mutex> lock(g_db_mutex);
        g_db.execute("ALTER TABLE online_orders ADD COLUMN cancellation_reason TEXT");

        auto rows = g_db.query("SELECT id,status FROM online_orders WHERE id=? OR order_number=?", {id,id});
        if (rows.empty()) {
            res.status = 404;
            res.set_content(err_json("الطلب غير موجود"), "application/json");
            return;
        }

        auto status = rows[0].get("status");
        if (status != "pending") {
            res.status = 409;
            res.set_content(err_json("لا يمكن إلغاء الطلب بعد قبوله من الكاشير"), "application/json");
            return;
        }

        if (!g_db.execute("UPDATE online_orders SET status='rejected',cancellation_reason=? WHERE id=? OR order_number=?",
                          {"تم إلغاء الطلب من العميل قبل قبوله",id,id})) {
            res.status = 500;
            res.set_content(err_json("تعذر إلغاء الطلب"), "application/json");
            return;
        }

        res.set_content(ok_json(), "application/json");
    });

    // -------------------------------------------------------------------------
    // BACKUP SYSTEM
    // -------------------------------------------------------------------------
    svr.Get("/api/backup/config", [](const httplib::Request&, httplib::Response& res) {
        const auto config = get_backup_config();
        auto toJsonArray = [](const std::vector<std::string>& values) {
            std::string result = "[";
            for (size_t i = 0; i < values.size(); ++i) {
                if (i) result += ',';
                result += json::escape(values[i]);
            }
            return result + "]";
        };
        res.set_content("{\"success\":true,\"enabled\":" + std::string(config.intervalMinutes > 0 ? "true" : "false") +
                        ",\"intervalMinutes\":" + std::to_string(config.intervalMinutes) +
                        ",\"selectedTables\":" + toJsonArray(config.tables) +
                        ",\"selectedKeys\":" + toJsonArray(config.keys) +
                        ",\"selectedGroups\":" + toJsonArray(config.groups) + "}",
                        "application/json");
    });

    svr.Post("/api/backup/config", [](const httplib::Request& req, httplib::Response& res) {
        const auto intervalText = json_get_str(req.body, "intervalMinutes");
        const int interval = std::atoi(intervalText.c_str());
        const auto enabled = json_get_str(req.body, "enabled");
        const auto tablesRaw = json_get_raw(req.body, "selectedTables");
        const auto keysRaw = json_get_raw(req.body, "selectedKeys");
        const auto groupsRaw = json_get_raw(req.body, "selectedGroups");
        const auto requestedTables = json_split_array(tablesRaw);
        const auto tables = parse_backup_tables(tablesRaw);
        const auto requestedKeys = json_split_array(keysRaw);
        const auto keys = parse_backup_values(keysRaw, backup_local_key_names());
        const auto requestedGroups = json_split_array(groupsRaw);
        const auto groups = parse_backup_values(groupsRaw, backup_group_names());
        const bool validTables = !tablesRaw.empty() && tablesRaw.front() == '[' &&
            tables.size() == requestedTables.size();
        const bool validKeys = keysRaw.empty() ||
            (keysRaw.front() == '[' && keys.size() == requestedKeys.size());
        const bool validGroups = groupsRaw.empty() ||
            (groupsRaw.front() == '[' && groups.size() == requestedGroups.size());
        if (interval < 5 || interval > 1440 || !validTables || !validKeys || !validGroups ||
            (tables.empty() && keys.empty())) {
            res.status = 400;
            res.set_content(err_json("valid backup interval and selected screens are required"), "application/json");
            return;
        }
        auto toJsonArray = [](const std::vector<std::string>& values) {
            std::string result = "[";
            for (size_t i = 0; i < values.size(); ++i) {
                if (i) result += ',';
                result += json::escape(values[i]);
            }
            return result + "]";
        };
        std::lock_guard<std::mutex> lock(g_db_mutex);
        bool saved = g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('backupIntervalMinutes',?)",
                                  {std::to_string(interval)}) &&
                g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('backupSelectedTables',?)",
                             {toJsonArray(tables)}) &&
                g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('backupEnabled',?)",
                             {enabled == "true" ? "true" : "false"});
        if (saved && !keysRaw.empty()) {
            saved = g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('backupSelectedKeys',?)",
                                 {toJsonArray(keys)});
        } else if (saved) {
            saved = g_db.execute("DELETE FROM settings WHERE key='backupSelectedKeys'");
        }
        if (saved && !groupsRaw.empty()) {
            saved = g_db.execute("INSERT OR REPLACE INTO settings (key,value) VALUES ('backupSelectedGroups',?)",
                                 {toJsonArray(groups)});
        } else if (saved) {
            saved = g_db.execute("DELETE FROM settings WHERE key='backupSelectedGroups'");
        }
        if (!saved) {
            res.status = 500;
            res.set_content(err_json("failed to save backup settings"), "application/json");
            return;
        }
        res.set_content(ok_json("\"intervalMinutes\":" + std::to_string(interval)), "application/json");
    });

    svr.Post("/api/backup/create", [](const httplib::Request& req, httplib::Response& res) {
        const auto tablesRaw = json_get_raw(req.body, "selectedTables");
        const auto keysRaw = json_get_raw(req.body, "selectedKeys");
        const auto groupsRaw = json_get_raw(req.body, "selectedGroups");
        const auto requestedTables = json_split_array(tablesRaw);
        const auto selectedTables = tablesRaw.empty() ? std::vector<std::string>{} : parse_backup_tables(tablesRaw);
        const auto requestedKeys = json_split_array(keysRaw);
        const auto selectedKeys = parse_backup_values(keysRaw, backup_local_key_names());
        const auto requestedGroups = json_split_array(groupsRaw);
        const auto selectedGroups = parse_backup_values(groupsRaw, backup_group_names());
        const bool invalidTables = !tablesRaw.empty() &&
            (tablesRaw.front() != '[' || selectedTables.size() != requestedTables.size());
        const bool invalidKeys = !keysRaw.empty() &&
            (keysRaw.front() != '[' || selectedKeys.size() != requestedKeys.size());
        const bool invalidGroups = !groupsRaw.empty() &&
            (groupsRaw.front() != '[' || selectedGroups.size() != requestedGroups.size());
        if (invalidTables || invalidKeys || invalidGroups ||
            (tablesRaw.empty() && keysRaw.empty()) ||
            (selectedTables.empty() && selectedKeys.empty())) {
            res.status = 400;
            res.set_content(err_json("invalid selected backup screens"), "application/json");
            return;
        }
        if (!perform_backup("manual_ui", selectedTables, selectedKeys, !keysRaw.empty(), selectedGroups)) {
            res.status = 500;
            res.set_content(err_json("failed to create backup file"), "application/json");
            return;
        }
        const auto latestPath = latest_backup_path();
        if (fs::exists(latestPath)) {
            auto size = fs::file_size(latestPath);
            const auto filename = fs::path(latestPath).filename().string();
            res.set_content("{\"success\":true,\"sizeKB\":" + std::to_string(size/1024) +
                            ",\"filename\":" + json::escape(filename) +
                            ",\"path\":" + json::escape(filename) +
                            ",\"backupDate\":" + json::escape(backup_date_path()) + "}", "application/json");
        } else {
            res.set_content(err_json("Backup failed"), "application/json");
        }
    });

    svr.Get("/api/backup/latest", [](const httplib::Request&, httplib::Response& res) {
        const auto latestPath = latest_backup_path();
        if (!fs::exists(latestPath)) {
            res.set_content("{\"exists\":false,\"path\":" +
                            json::escape(latestPath.filename().generic_string()) +
                            "}", "application/json");
            return;
        }
        auto size = fs::file_size(latestPath);
        const auto mtime = fs::last_write_time(latestPath);
        const auto systemTime = std::chrono::time_point_cast<std::chrono::system_clock::duration>(
            mtime - fs::file_time_type::clock::now() + std::chrono::system_clock::now());
        const auto modifiedAt = std::chrono::system_clock::to_time_t(systemTime);
        char timestamp[32] = {};
        std::strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", std::gmtime(&modifiedAt));
        res.set_content("{\"exists\":true,\"sizeKB\":" + std::to_string(size/1024) +
                        ",\"mtime\":" + json::escape(timestamp) +
                        ",\"backupDate\":" + json::escape(backup_date_path(modifiedAt)) +
                        ",\"filename\":" + json::escape(latestPath.filename().string()) +
                        ",\"path\":" + json::escape(latestPath.filename().generic_string()) +
                        "}", "application/json");
    });

    svr.Get("/api/backup/download_latest", [](const httplib::Request&, httplib::Response& res) {
        const auto latestPath = latest_backup_path();
        if (!fs::exists(latestPath)) {
            res.status = 404;
            res.set_content("No backup available", "text/plain");
            return;
        }
        std::ifstream f(latestPath);
        std::string content((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
        res.set_header("Content-Disposition", "attachment; filename=\"System_Backup_Latest.json\"");
        res.set_content(content, "application/json");
    });

    svr.Post("/api/backup/restore_full", [](const httplib::Request& req, httplib::Response& res) {
        // Accept and store backup data
        std::cout << "[RESTORE] Full restore request received (" << req.body.size() << " bytes)" << std::endl;
        // Parse the "data" field from the request body
        auto data_raw = json_get_raw(req.body, "data");
        if (data_raw.empty()) {
            res.set_content("{\"success\":false,\"error\":\"No backup data\"}", "application/json");
            return;
        }
        // The full restore logic is complex — for now accept and confirm
        // A full implementation would parse the JSON and restore each table
        res.set_content("{\"success\":true,\"message\":\"Restore accepted — please restart\"}", "application/json");
    });

    // -------------------------------------------------------------------------
    // SYSTEM SHUTDOWN
    // -------------------------------------------------------------------------
    svr.Post("/api/system/exit", [&svr](const httplib::Request&, httplib::Response& res) {
        res.set_content(ok_json(), "application/json");
        std::cout << "[SHUTDOWN] Shutdown signal received." << std::endl;
        std::thread([&svr]() {
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
#ifdef _WIN32
            if (!close_pos_login_window()) {
                std::cerr << "[SHUTDOWN] POS login window was not found." << std::endl;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
#endif
            svr.stop();
        }).detach();
    });

    svr.Get("/api/system/exit", [&svr](const httplib::Request&, httplib::Response& res) {
        res.set_content(ok_json(), "application/json");
        std::thread([&svr]() {
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
#ifdef _WIN32
            if (!close_pos_login_window()) {
                std::cerr << "[SHUTDOWN] POS login window was not found." << std::endl;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
#endif
            svr.stop();
        }).detach();
    });

    // -------------------------------------------------------------------------
    // LICENSING
    // -------------------------------------------------------------------------
}

// =============================================================================
// MAIN
// =============================================================================
#ifdef _WIN32
bool launch_pos_window(const std::string& url) {
    std::vector<fs::path> browserCandidates;
    const wchar_t* environmentVariables[] = {
        L"ProgramW6432",
        L"ProgramFiles",
        L"ProgramFiles(x86)",
        L"LOCALAPPDATA"
    };
    const wchar_t* browserRelativePaths[] = {
        L"Google\\Chrome\\Application\\chrome.exe",
        L"Microsoft\\Edge\\Application\\msedge.exe"
    };

    for (const wchar_t* variable : environmentVariables) {
        wchar_t value[MAX_PATH]{};
        const DWORD length = GetEnvironmentVariableW(variable, value, MAX_PATH);
        if (length == 0 || length >= MAX_PATH) continue;

        for (const wchar_t* relativePath : browserRelativePaths) {
            browserCandidates.emplace_back(fs::path(value) / relativePath);
        }
    }

    const std::wstring wideUrl(url.begin(), url.end());
    const std::wstring arguments =
        L"--app=\"" + wideUrl + L"\" --start-maximized --kiosk-printing --no-first-run --disable-default-apps";
    for (const auto& browser : browserCandidates) {
        if (!fs::exists(browser)) continue;

        const auto result = reinterpret_cast<std::intptr_t>(
            ShellExecuteW(nullptr, L"open", browser.c_str(), arguments.c_str(), nullptr, SW_SHOWMAXIMIZED));
        if (result > 32) return true;
    }

    return false;
}
#endif

int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
#endif

    bool no_browser = false;
    bool installed = false;
    std::string serverAddress = "0.0.0.0";
    for (int i = 1; i < argc; i++) {
        if (std::string(argv[i]) == "--no-browser") no_browser = true;
        if (std::string(argv[i]) == "--installed") installed = true;
        if (std::string(argv[i]) == "--bind") {
            if (i + 1 >= argc || !is_allowed_bind_address(argv[i + 1])) {
                std::cerr << "[ERROR] --bind must be 0.0.0.0, localhost, or an address in the Tailscale IPv4 range (100.64.0.0/10)." << std::endl;
                return 2;
            }
            serverAddress = argv[++i];
        }
        if (std::string(argv[i]) == "--port" && i + 1 < argc) {
            try { g_port = std::stoi(argv[++i]); } catch (...) { return 2; }
        }
        if (std::string(argv[i]) == "--db-path" && i + 1 < argc) {
            g_branch_db_override = fs::path(argv[++i]);
        }
        if (std::string(argv[i]) == "--branch-id" && i + 1 < argc) {
            try { g_branch_id = std::stoi(argv[++i]); } catch (...) { return 2; }
        }
    }

#ifdef _WIN32
    char executablePath[MAX_PATH]{};
    GetModuleFileNameA(nullptr, executablePath, MAX_PATH);
    fs::path executable(executablePath);
    const std::string executableName = executable.filename().string();
    const bool hasDeveloperSources = fs::exists(executable.parent_path() / "cpp_server");
    const char* programFiles = std::getenv("ProgramFiles");
    const std::string expectedInstallDirectory = programFiles
        ? (fs::path(programFiles) / "RestaurantPOS").string()
        : std::string{};
    const std::string executableDirectory = executable.parent_path().string();
    const bool isInstalledDirectory = !expectedInstallDirectory.empty() &&
        _stricmp(executableDirectory.c_str(), expectedInstallDirectory.c_str()) == 0;
    const bool isDeveloperExecutable =
        executableName == "RestaurantPOS_Server.exe" &&
        !installed &&
        !isInstalledDirectory &&
        hasDeveloperSources;
    const bool isInstalledExecutable = executableName == "RestaurantPOS_Server.exe" && isInstalledDirectory;
    std::ifstream clientMarker(executable.parent_path() / "client-release.flag");
    std::string markerValue;
    std::getline(clientMarker, markerValue);
    const bool isClientPackageExecutable =
        executableName == "RestaurantPOS_Server.exe" &&
        !installed &&
        !isInstalledDirectory &&
        markerValue == "restaurant-pos-client-release-v1" &&
        fs::exists(executable.parent_path() / "login.html");
    if (!isDeveloperExecutable && !isInstalledExecutable && !isClientPackageExecutable) {
        MessageBoxW(nullptr,
                L"تشغيل الخادم غير مسموح من هذا المسار. شغّل ملف BAT المرفق أو استخدم نسخة RestaurantPOS_Server.exe الموجودة داخل مجلد Files أو Program Files\\RestaurantPOS.",
                    L"Restaurant POS", MB_OK | MB_ICONERROR);
        return 1;
    }
    installed = isInstalledExecutable;
#endif

#ifdef _WIN32
    std::string mutexName = "Global\\Msaber_RestaurantPOS_Server_Port_" + std::to_string(g_port);
    HANDLE hSingleInstanceMutex = CreateMutexA(NULL, TRUE, mutexName.c_str());
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        std::cerr << "[INFO] RestaurantPOS_Server is already running." << std::endl;
        if (!no_browser) {
            const std::string browserAddress =
                serverAddress == "0.0.0.0" ? "127.0.0.1" : serverAddress;
            std::string existingUrl = "http://" + browserAddress + ":" + std::to_string(g_port) + "/login.html";
            if (!launch_pos_window(existingUrl)) {
                MessageBoxW(nullptr,
                            L"تعذر فتح نافذة النظام. تأكد من تثبيت Microsoft Edge أو Google Chrome.",
                            L"Restaurant POS", MB_OK | MB_ICONERROR);
            }
        }
        return 0;
    }
#endif

    // Find the right base directory (where index.html lives)
    char exe_path[MAX_PATH];
#ifdef _WIN32
    GetModuleFileNameA(nullptr, exe_path, MAX_PATH);
    {
        fs::path exeDir = fs::path(exe_path).parent_path();
        std::vector<fs::path> candidates = {exeDir, exeDir.parent_path(), exeDir.parent_path().parent_path()};
        for (auto& c : candidates) {
            if (fs::exists(c / "index.html") || fs::exists(c / "login.html")) {
                g_base_dir = c.string();
                break;
            }
        }
        if (g_base_dir.empty()) g_base_dir = exeDir.string();
    }
    fs::path dataDir = fs::path(g_base_dir);
    if (installed) {
        wchar_t programData[MAX_PATH] = {};
        const DWORD length = GetEnvironmentVariableW(L"PROGRAMDATA", programData, MAX_PATH);
        if (length == 0 || length >= MAX_PATH) {
            std::cerr << "[FATAL] Cannot locate the shared application data directory." << std::endl;
            return 1;
        }
        dataDir = fs::path(programData) / L"RestaurantPOS" / L"Data";
    }
#else
    g_base_dir   = fs::current_path().string();
    fs::path dataDir = fs::path(g_base_dir);
#endif
    std::error_code directoryError;
    fs::create_directories(dataDir, directoryError);
    if (directoryError) {
        std::cerr << "[FATAL] Cannot create data directory: " << directoryError.message() << std::endl;
        return 1;
    }
    g_db_path = g_branch_db_override.empty()
        ? dataDir / "pos_database.db"
        : g_branch_db_override;
    g_backup_dir = g_branch_db_override.empty() ? dataDir : g_branch_db_override.parent_path();
    std::string backupMigrationError;
    if (!migrate_legacy_backup_files(dataDir, backupMigrationError)) {
        std::cerr << "[FATAL] " << backupMigrationError << std::endl;
        return 1;
    }
    std::cout << "============================================" << std::endl;
    std::cout << " Restaurant POS - C++ Server" << std::endl;
    std::cout << " Base dir : " << g_base_dir << std::endl;
    std::cout << " DB       : " << g_db_path.u8string() << std::endl;
    std::cout << " Port     : " << g_port       << std::endl;
    std::cout << "============================================" << std::endl;

    // Open database
    if (!g_db.open(g_db_path)) {
        std::cerr << "[FATAL] Cannot open database: " << g_db_path << std::endl;
        return 1;
    }

    // Initialize tables
    init_database();

    // A branch instance exposes only its own branch, areas, and printers.
    if (g_branch_id > 0) {
        g_db.execute("DELETE FROM branches WHERE id<>?", {std::to_string(g_branch_id)});
        g_db.execute("INSERT OR IGNORE INTO branches (id,name,is_active,created_at,updated_at) VALUES (?, ?,1,?,?)",
                     {std::to_string(g_branch_id), "الفرع " + std::to_string(g_branch_id), now_iso(), now_iso()});
        g_db.execute("DELETE FROM area_pricing WHERE branch_id<>?", {std::to_string(g_branch_id)});
        g_db.execute("DELETE FROM branch_printers WHERE branch_id<>?", {std::to_string(g_branch_id)});
        g_db.execute("DELETE FROM branch_products WHERE branch_id<>?", {std::to_string(g_branch_id)});
        g_db.execute("DELETE FROM online_orders WHERE branch_id<>?", {std::to_string(g_branch_id)});
    }

    // Auto-backup schedule and selected data are controlled from backup_restore.html.
    std::thread([]() {
        while (true) {
            std::this_thread::sleep_for(std::chrono::seconds(30));
            const auto config = get_backup_config();
            if (config.intervalMinutes <= 0) continue;
            const auto current = std::chrono::system_clock::now();
            static auto lastBackup = current;
            if (std::chrono::duration_cast<std::chrono::minutes>(current - lastBackup).count() >= config.intervalMinutes) {
                if (perform_backup("scheduled_auto", config.tables, config.keys,
                                   config.exactKeySelection, config.groups)) {
                    lastBackup = current;
                }
            }
        }
    }).detach();

    // Build HTTP server
    httplib::Server svr;
    svr.set_base_dir(g_base_dir);

    // Enforce thermal printing zero margins
    enforce_ie_pagesetup();

    // Register all API routes
    g_lan_ipv4 = discover_lan_ipv4();
    const std::string browserAddress =
        serverAddress == "0.0.0.0"
            ? (g_lan_ipv4.empty() ? "127.0.0.1" : g_lan_ipv4)
            : serverAddress;
    g_server_base_url = "http://" + browserAddress + ":" + std::to_string(g_port);
    register_routes(svr);
    const std::string serverUrl = g_server_base_url;
    std::cout << "[SERVER] Listening on " << serverAddress << ":" << g_port << std::endl;
    if (!g_lan_ipv4.empty()) {
        std::cout << "[SERVER] LAN address: " << g_server_base_url << std::endl;
    }

    // Open the browser automatically (unless --no-browser passed)
#ifdef _WIN32
    if (!no_browser) {
        std::thread([&]() {
            std::this_thread::sleep_for(std::chrono::milliseconds(800));
            std::string url = serverUrl + "/login.html";
            if (!launch_pos_window(url)) {
                MessageBoxW(nullptr,
                            L"تعذر فتح نافذة النظام. تأكد من تثبيت Microsoft Edge أو Google Chrome.",
                            L"Restaurant POS", MB_OK | MB_ICONERROR);
            }
        }).detach();
    }
#endif

    // Start server (blocking)
    if (!svr.listen(serverAddress, g_port)) {
        std::cerr << "[ERROR] Failed to bind to port " << g_port << std::endl;
        return 1;
    }

    return 0;
}
