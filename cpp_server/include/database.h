#pragma once
#include <string>
#include <vector>
#include <functional>
#include <stdexcept>
#include <filesystem>
#include "../include/sqlite3.h"

// Simple C++ wrapper around SQLite3
struct Row {
    std::vector<std::string> columns;
    std::vector<std::string> values;

    std::string get(const std::string& col, const std::string& def = "") const {
        for (size_t i = 0; i < columns.size(); i++) {
            if (columns[i] == col) return values[i];
        }
        return def;
    }
    int getInt(const std::string& col, int def = 0) const {
        auto v = get(col);
        return v.empty() ? def : std::stoi(v);
    }
    double getDouble(const std::string& col, double def = 0.0) const {
        auto v = get(col);
        return v.empty() ? def : std::stod(v);
    }
};

using Rows = std::vector<Row>;

class Database {
public:
    Database() = default;
    ~Database() { if (db_) sqlite3_close(db_); }

    bool open(const std::filesystem::path& path) {
#ifdef _WIN32
        int rc = sqlite3_open16(path.c_str(), &db_);
#else
        int rc = sqlite3_open(path.string().c_str(), &db_);
#endif
        if (rc != SQLITE_OK) return false;
        exec("PRAGMA journal_mode=WAL;");
        exec("PRAGMA foreign_keys=ON;");
        return true;
    }

    bool exec(const std::string& sql) {
        char* err = nullptr;
        int rc = sqlite3_exec(db_, sql.c_str(), nullptr, nullptr, &err);
        if (err) sqlite3_free(err);
        return rc == SQLITE_OK;
    }

    Rows query(const std::string& sql, const std::vector<std::string>& params = {}) {
        Rows rows;
        sqlite3_stmt* stmt = nullptr;
        if (sqlite3_prepare_v2(db_, sql.c_str(), -1, &stmt, nullptr) != SQLITE_OK) return rows;

        for (int i = 0; i < (int)params.size(); i++) {
            sqlite3_bind_text(stmt, i + 1, params[i].c_str(), -1, SQLITE_TRANSIENT);
        }

        int cols = sqlite3_column_count(stmt);
        std::vector<std::string> colNames;
        for (int i = 0; i < cols; i++) {
            colNames.push_back(sqlite3_column_name(stmt, i));
        }

        while (sqlite3_step(stmt) == SQLITE_ROW) {
            Row row;
            row.columns = colNames;
            for (int i = 0; i < cols; i++) {
                const char* val = (const char*)sqlite3_column_text(stmt, i);
                row.values.push_back(val ? val : "");
            }
            rows.push_back(row);
        }
        sqlite3_finalize(stmt);
        return rows;
    }

    bool execute(const std::string& sql, const std::vector<std::string>& params = {}) {
        sqlite3_stmt* stmt = nullptr;
        if (sqlite3_prepare_v2(db_, sql.c_str(), -1, &stmt, nullptr) != SQLITE_OK) return false;
        for (int i = 0; i < (int)params.size(); i++) {
            sqlite3_bind_text(stmt, i + 1, params[i].c_str(), -1, SQLITE_TRANSIENT);
        }
        int rc = sqlite3_step(stmt);
        sqlite3_finalize(stmt);
        return rc == SQLITE_DONE || rc == SQLITE_ROW;
    }

    long long lastInsertId() { return sqlite3_last_insert_rowid(db_); }

    std::string lastError() {
        return db_ ? sqlite3_errmsg(db_) : "No database";
    }

    // Attempt ALTER TABLE — ignore errors (for migrations)
    void tryAlter(const std::string& sql) {
        exec(sql);
    }

private:
    sqlite3* db_ = nullptr;
};
