// The desktop shell: the web app, plus three things a web page cannot do for itself.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use keyring::{Entry, Error as KeyError};
use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

fn session() -> Result<Entry, String> {
    Entry::new("com.elimuvex.desktop", "session").map_err(|e| e.to_string())
}

/// The sign-in kept in the system keychain, if there is one.
#[tauri::command(async)]
fn token_get() -> Result<Option<String>, String> {
    match session()?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(KeyError::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
fn token_set(value: Option<String>) -> Result<(), String> {
    let entry = session()?;
    match value {
        Some(token) => entry.set_password(&token).map_err(|e| e.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(KeyError::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}

/// Asks where to save, then writes there. The page never chooses the place, only suggests a file name.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(value) => serde_json::from_value::<Vec<u8>>(value.clone()).map_err(|e| e.to_string())?,
    };
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let Some(chosen) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![token_get, token_set, save_file])
        .run(tauri::generate_context!())
        .expect("ELIMUVEX could not start");
}
