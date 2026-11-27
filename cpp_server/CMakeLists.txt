cmake_minimum_required(VERSION 3.20)
project(RestaurantPOS VERSION 1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Release build by default
if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

# Windows subsystem — hide console window in production
# Comment out the next line during development to see the console
if(WIN32)
    set(CMAKE_WIN32_EXECUTABLE TRUE)  # hide console window
endif()

# Source files
set(SOURCES
    src/main.cpp
    src/sqlite3.c
)

add_executable(RestaurantPOS ${SOURCES})
set_target_properties(RestaurantPOS PROPERTIES OUTPUT_NAME "RestaurantPOS_Server")

# Include directories
target_include_directories(RestaurantPOS PRIVATE
    ${CMAKE_SOURCE_DIR}/include
)

# Windows libraries
if(WIN32)
    target_link_libraries(RestaurantPOS PRIVATE
        ws2_32      # Winsock2
        shell32     # ShellExecute
        bcrypt      # RSA license signature verification
        advapi32    # Windows machine identifier
        winhttp     # HTTPS trusted UTC time for license expiry
    )
    # Use main() entry point (not WinMain) even with WIN32_EXECUTABLE
    target_link_options(RestaurantPOS PRIVATE "/ENTRY:mainCRTStartup")
endif()

# Compiler options
if(MSVC)
    set_property(TARGET RestaurantPOS PROPERTY
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    target_compile_options(RestaurantPOS PRIVATE
        /W3
        /utf-8
        /O2
        /MP
    )
    # SQLite C file — compile as C, not C++
    set_source_files_properties(src/sqlite3.c PROPERTIES LANGUAGE C)
    target_compile_definitions(RestaurantPOS PRIVATE
        _CRT_SECURE_NO_WARNINGS
        SQLITE_THREADSAFE=1
        WIN32_LEAN_AND_MEAN
        NOMINMAX
    )
else()
    target_compile_options(RestaurantPOS PRIVATE -O2 -Wall)
    target_link_libraries(RestaurantPOS PRIVATE pthread dl)
endif()

message(STATUS "Build type: ${CMAKE_BUILD_TYPE}")
message(STATUS "Compiler: ${CMAKE_CXX_COMPILER_ID}")
message(STATUS "Output: RestaurantPOS_Server.exe")
