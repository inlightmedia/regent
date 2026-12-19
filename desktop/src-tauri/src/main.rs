#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::Manager;

const REGENT_PORT: u16 = 7447;
const VOICE_PORT: u16 = 8765;

struct ManagedChild(Mutex<Option<Child>>);

fn find_node_binary() -> String {
    let candidates = [
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/usr/bin/node",
        "node",
    ];
    for c in candidates {
        if c == "node" || PathBuf::from(c).exists() {
            return c.to_string();
        }
    }
    "node".to_string()
}

fn resolve_regent_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    // 1. Bundled inside the .app Resources directory (release build)
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("regent-app");
        if bundled.join("bin/regent").exists() {
            return Some(bundled);
        }
    }

    // 2. Local development repo layout (desktop/src-tauri -> ../../)
    if let Ok(cwd) = std::env::current_dir() {
        for candidate in [
            cwd.join("../.."),
            cwd.join(".."),
            cwd.clone(),
        ] {
            if candidate.join("bin/regent").exists() {
                return Some(candidate);
            }
        }
    }
    None
}

fn wait_for_port(port: u16, attempts: usize) -> bool {
    let addr = format!("127.0.0.1:{port}");
    for _ in 0..attempts {
        if TcpStream::connect(&addr).is_ok() {
            return true;
        }
        thread::sleep(Duration::from_millis(120));
    }
    false
}

/// Ask any running local Voice Liaison service to evict AI models and exit cleanly (0 MB RAM).
fn shutdown_voice_service_if_running() {
    if let Ok(mut stream) = TcpStream::connect(format!("127.0.0.1:{VOICE_PORT}")) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
        let req = format!(
            "POST /shutdown HTTP/1.1\r\nHost: 127.0.0.1:{VOICE_PORT}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        let _ = stream.write_all(req.as_bytes());
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(ManagedChild(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle().clone();

            // Spawn Regent's local Node HTTP UI server unless already running on 7447
            if TcpStream::connect(format!("127.0.0.1:{REGENT_PORT}")).is_err() {
                if let Some(root) = resolve_regent_root(&handle) {
                    let node = find_node_binary();
                    let regent_bin = root.join("bin/regent");
                    if let Ok(child) = Command::new(node)
                        .arg(regent_bin)
                        .arg("ui")
                        .arg("--port")
                        .arg(REGENT_PORT.to_string())
                        .current_dir(&root)
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                    {
                        if let Ok(mut guard) = handle.state::<ManagedChild>().0.lock() {
                            *guard = Some(child);
                        }
                    }
                }
            }

            // Wait briefly for the local Node server, then point WKWebView at it
            let nav_handle = handle.clone();
            thread::spawn(move || {
                if wait_for_port(REGENT_PORT, 50) {
                    if let Some(window) = nav_handle.get_webview_window("main") {
                        let url = format!("http://127.0.0.1:{REGENT_PORT}");
                        if let Ok(parsed) = url.parse() {
                            let _ = window.navigate(parsed);
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Regent desktop app");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // 1. Terminate local Regent Node server
            if let Ok(mut guard) = app_handle.state::<ManagedChild>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
            // 2. Evict Ollama + MLX models & stop Voice Liaison service so 0 MB RAM remains
            shutdown_voice_service_if_running();
        }
    });
}
