// The modules live in the library, which the window uses too: declaring them here again would compile them twice.
use open_firenet_installer::{board_probe, cli_i18n, discovery, flasher_ota, flasher_serial, github, recorder, wifi_setup};

use anyhow::Result;
use clap::{Parser, Subcommand};
use cli_i18n::CliLang;
use colored::*;
use dialoguer::{Confirm, Select};
use std::path::PathBuf;

use discovery::NetworkScanner;
use flasher_ota::OtaFlasher;
use flasher_serial::SerialFlasher;
use github::GitHubClient;
use wifi_setup::WifiSetup;

#[derive(Parser)]
#[command(
    name = "open-firenet-installer",
    author = "Open Firenet Community",
    version = env!("CARGO_PKG_VERSION"),
    about = "Universal installation, USB flashing and OTA update tool for Open Firenet"
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,

    /// Open the window
    #[arg(long)]
    gui: bool,

    /// Use the interactive menu in the terminal
    #[arg(long)]
    cli: bool,

    /// Language of the texts: fr, en, de, it or es (default: the system's, else French)
    #[arg(short, long)]
    lang: Option<String>,

    /// Print the journal as it goes: each step of the exchanges with the board, and each failure with its cause
    #[arg(long, global = true)]
    debug: bool,
}

#[derive(Subcommand)]
enum Commands {
    /// Scan the local network for Open Firenet dongles
    Scan {
        #[arg(short, long)]
        subnet: Option<String>,
    },
    /// Flash the dongle over USB (first flash or reinstall)
    Flash {
        #[arg(short, long)]
        port: Option<String>,
        #[arg(short, long)]
        file: Option<PathBuf>,
        #[arg(short, long)]
        release: Option<String>,
    },
    /// Update the dongle over Wi-Fi
    Ota {
        #[arg(short, long)]
        ip: String,
        #[arg(short, long)]
        file: Option<PathBuf>,
        #[arg(short, long)]
        release: Option<String>,
        /// Update password of the dongle, if one was set (asked for when left out)
        #[arg(long)]
        password: Option<String>,
    },
    /// Set or remove the password asked for wireless updates (over USB)
    OtaPassword {
        #[arg(short, long)]
        port: Option<String>,
    },
    /// Set the dongle's Wi-Fi over USB
    WifiSetup {
        #[arg(short, long)]
        port: Option<String>,
    },
    /// Record a heating cycle of the stove to a file (the stove is only read)
    Record {
        /// Address of the dongle
        #[arg(short, long)]
        ip: String,
        /// How long to record, in minutes
        #[arg(short, long, default_value = "120")]
        minutes: u64,
        /// File to write (default: open-firenet-cycle-<date>.log in the current directory)
        #[arg(short, long)]
        out: Option<PathBuf>,
    },
    /// Look at the board plugged in over USB, without writing to it
    Probe {
        #[arg(short, long)]
        port: Option<String>,
    },
    /// List the releases published on GitHub
    ListReleases,
    /// Open the serial monitor
    Monitor {
        #[arg(short, long)]
        port: Option<String>,
        #[arg(short, long, default_value = "115200")]
        baud: u32,
    },
}

fn print_banner(lang: CliLang) {
    println!("{}", "╔═══════════════════════════════════════════════════════════════╗".cyan().bold());
    println!("{}", "║                 🔥  OPEN-FIRENET INSTALLER  🔥                ║".cyan().bold());
    println!("{}", format!("║{:^63}║", lang.banner_subtitle()).cyan().bold());
    println!("{}", "╚═══════════════════════════════════════════════════════════════╝".cyan().bold());
    println!();
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    if cli.debug {
        open_firenet_installer::journal::echo_to_stderr();
    }

    let lang = match cli.lang.as_deref() {
        Some(l) => CliLang::from_str(l),
        None => CliLang::detect(),
    };

    match cli.command {
        Some(Commands::Scan { subnet }) => cmd_scan(subnet, lang)?,
        Some(Commands::Flash { port, file, release }) => cmd_flash(port, file, release, lang)?,
        Some(Commands::Ota { ip, file, release, password }) => cmd_ota(&ip, file, release, password, lang)?,
        Some(Commands::OtaPassword { port }) => cmd_ota_password(port, lang)?,
        Some(Commands::WifiSetup { port }) => cmd_wifi_setup(port, lang)?,
        Some(Commands::Record { ip, minutes, out }) => cmd_record(&ip, minutes, out, lang)?,
        Some(Commands::Probe { port }) => {
            let port = choose_serial_port(port, lang)?;
            let report = board_probe::probe(&port, lang)?;
            let psram_desc = if report.psram {
                format!(" | psram: {} MB", report.psram_bytes / (1024 * 1024))
            } else if report.psram_bytes > 0 {
                format!(" | psram: {} MB quad (not supported)", report.psram_bytes / (1024 * 1024))
            } else {
                String::new()
            };
            println!("chip: {} | flash: {} bytes{} | state: {:?}", report.chip, report.flash_bytes, psram_desc, report.state);
            for p in &report.partitions {
                println!("  {:<10} type {:#04x} subtype {:#04x} offset {:#08x} size {:#08x}", p.label, p.kind, p.subtype, p.offset, p.size);
            }
        }
        Some(Commands::ListReleases) => cmd_list_releases(lang)?,
        Some(Commands::Monitor { port, baud }) => cmd_monitor(port, baud, lang)?,
        None => {
            let has = |name: &str| std::env::var_os(name).is_some();
            let window = opens_window(
                cli.cli,
                cli.gui,
                cfg!(target_os = "linux"),
                has("DISPLAY") || has("WAYLAND_DISPLAY"),
                has("SSH_CONNECTION") || has("SSH_TTY"),
            );
            if window {
                // Windows gives a double-clicked program a console window of its own: close it, the window is enough.
                #[cfg(windows)]
                hide_own_console();
                open_firenet_installer::run();
            } else {
                run_interactive_menu(lang)?;
            }
        }
    }

    Ok(())
}

/// Records a heating cycle to a file. The lines typed meanwhile go into the file as notes.
fn cmd_record(ip: &str, minutes: u64, out: Option<PathBuf>, lang: CliLang) -> Result<()> {
    let path = out.unwrap_or_else(recorder::default_path);
    // A bridge whose page and API ask for a password (firmware 6.0): it is typed here and kept for this run only.
    if open_firenet_installer::http_auth::bridge_asks_password(ip) == Some(true) {
        let password = dialoguer::Password::new().with_prompt(lang.ota_password_prompt()).interact()?;
        open_firenet_installer::http_auth::remember(ip, &password);
    }
    println!("{}", lang.record_started(&path.display().to_string(), minutes));
    println!("{}\n", lang.record_hint());

    let (send, notes) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(|l| l.ok()) {
            if send.send(line).is_err() {
                break;
            }
        }
    });

    let changes = recorder::record(
        ip,
        &path,
        std::time::Duration::from_secs(minutes * 60),
        std::time::Duration::from_secs(2),
        &notes,
        &|| false,
        lang,
        |progress| match progress {
            recorder::Progress::Line(line) if !line.contains(" ANALOG ") && !line.contains(" START ") => println!("{}", line),
            _ => {}
        },
    )?;
    println!("\n{} {}", "✔".green().bold(), lang.record_done(changes, &path.display().to_string()));
    Ok(())
}

/// Without a command, whether the window opens (true) or the menu in the terminal (false).
///
/// `--cli` and `--gui` decide when given. Otherwise the window is the default, except where there is no screen to
/// show it on: a Linux session without a display server, or a session opened over SSH. The display variables only
/// exist on Linux: testing them on every system sent Windows and macOS to the terminal menu.
fn opens_window(cli_flag: bool, gui_flag: bool, linux: bool, has_display: bool, over_ssh: bool) -> bool {
    if cli_flag {
        return false;
    }
    if gui_flag {
        return true;
    }
    if over_ssh {
        return false;
    }
    !linux || has_display
}

/// Detaches the program from its console. Started by a double click, the console belongs to this program alone
/// and its window closes; started from a terminal, that terminal is left as it is.
#[cfg(windows)]
fn hide_own_console() {
    extern "system" {
        fn FreeConsole() -> i32;
    }
    unsafe {
        FreeConsole();
    }
}

/// In the menu, a failed action is shown and the menu stays: returning the error would end the program, and on
/// Windows the window closes before the message can be read.
fn report_menu_error(result: Result<()>) {
    if let Err(e) = result {
        eprintln!("\n{} {:#}", "✖".red().bold(), e);
    }
}

fn run_interactive_menu(mut lang: CliLang) -> Result<()> {
    loop {
        print_banner(lang);

        let choices = lang.menu_choices();
        let lang_switch_opt = lang.switch_language_choice();

        let mut menu_items = choices.to_vec();
        menu_items.push(lang_switch_opt);

        let selection = Select::new()
            .with_prompt(lang.menu_title())
            .items(&menu_items)
            .default(0)
            .interact()?;

        println!();

        match selection {
            0 => report_menu_error(cmd_scan(None, lang)),
            1 => report_menu_error(cmd_flash(None, None, None, lang)),
            2 => report_menu_error(interactive_ota(lang)),
            3 => report_menu_error(cmd_wifi_setup(None, lang)),
            4 => report_menu_error(cmd_list_releases(lang)),
            5 => report_menu_error(cmd_monitor(None, 115200, lang)),
            6 => {
                println!("{}", lang.goodbye());
                break;
            }
            7 => {
                let lang_opts = [
                    "🇫🇷 Français",
                    "🇬🇧 English",
                    "🇩🇪 Deutsch",
                    "🇮🇹 Italiano",
                    "🇪🇸 Español",
                ];
                let chosen = Select::new()
                    .with_prompt("Choisir la langue / Select language / Sprache wählen / Scegli la lingua / Seleccionar idioma:")
                    .items(&lang_opts)
                    .default(match lang {
                        CliLang::Fr => 0,
                        CliLang::En => 1,
                        CliLang::De => 2,
                        CliLang::It => 3,
                        CliLang::Es => 4,
                    })
                    .interact()?;
                lang = match chosen {
                    0 => CliLang::Fr,
                    1 => CliLang::En,
                    2 => CliLang::De,
                    3 => CliLang::It,
                    4 => CliLang::Es,
                    _ => CliLang::Fr,
                };
                continue;
            }
            _ => unreachable!(),
        }

        println!("\n{}", "─".repeat(60).dimmed());
        if !Confirm::new().with_prompt(lang.menu_return_prompt()).default(true).interact()? {
            break;
        }
        println!();
    }
    Ok(())
}

fn cmd_scan(subnet: Option<String>, lang: CliLang) -> Result<()> {
    println!("{}", lang.scan_searching().bold());

    // 1. Essai mDNS
    let mut found = NetworkScanner::probe_mdns_hosts(lang);

    // 2. Essai subnet si non trouvé ou demandé
    if found.is_empty() {
        let prefixes = if let Some(s) = subnet {
            vec![s]
        } else {
            NetworkScanner::detect_local_prefixes()
        };

        for prefix in prefixes {
            let res = NetworkScanner::scan_subnet(&prefix, lang);
            found.extend(res);
            if !found.is_empty() { break; }
        }
    }

    if found.is_empty() {
        println!("{}", lang.scan_not_found().red().bold());
        for line in lang.scan_tips() {
            println!("{}", line);
        }
    } else {
        println!("{}", lang.scan_found(found.len()).green().bold());
        for (i, d) in found.iter().enumerate() {
            println!("\n  [{}] {}: {}", i + 1, lang.label_ip(), d.ip.cyan().bold());
            println!("      {}: {}", lang.label_hostname(), d.hostname.dimmed());
            println!("      {}: {}", lang.label_stove_model(), d.stove_model.yellow().bold());
            println!("      {}: {}", lang.label_stove_state(), d.stove_state.white());
            println!("      {}: {}", lang.label_wifi_signal(), d.wifi_rssi);
            println!("      {}: {}", lang.label_firmware_version(), d.firmware_version);
            println!("      {}: http://{}/", lang.label_web_access(), d.ip);
        }
    }
    Ok(())
}

fn cmd_flash(port: Option<String>, file: Option<PathBuf>, release: Option<String>, lang: CliLang) -> Result<()> {
    println!("{}", lang.flash_usb_title().bold());
    println!("{}\n", lang.usb_native_hint().dimmed());

    let selected_port = choose_serial_port(port, lang)?;
    let probe_result = board_probe::probe(&selected_port, lang);
    let is_psram = probe_result.as_ref().map(|r| r.psram).unwrap_or(false);
    if is_psram {
        let mb = probe_result.as_ref().map(|r| r.psram_bytes / (1024 * 1024)).unwrap_or(8);
        println!("{}", lang.psram_detected(mb).cyan());
    } else if let Some(bytes) = probe_result.as_ref().ok().map(|r| r.psram_bytes).filter(|b| *b > 0) {
        println!("{}", lang.psram_quad_unsupported(bytes / (1024 * 1024)).yellow());
    }

    let bin_path = if let Some(f) = file {
        if let Ok(info) = board_probe::inspect_firmware_file(&f) {
            if !info.is_valid {
                println!("{}", lang.local_file_invalid().red().bold());
            } else if is_psram && !info.has_psram {
                println!("{}", lang.local_file_no_psram().yellow());
            } else if !is_psram && info.has_psram {
                println!("{}", lang.local_file_requires_psram().red().bold());
            } else if is_psram && info.has_psram {
                println!("{}", lang.local_file_psram_match().cyan());
            }
        }
        f
    } else {
        choose_or_download_firmware(true, release, is_psram, lang)?
    };

    SerialFlasher::flash_factory_bin(&selected_port, &bin_path, 460800, lang, |_pct, _msg| {})?;
    println!("\n{}", lang.usb_post_flash_hint().cyan());
    Ok(())
}

fn cmd_ota_password(port: Option<String>, lang: CliLang) -> Result<()> {
    let selected_port = choose_serial_port(port, lang)?;
    let password = dialoguer::Password::new()
        .with_prompt(lang.ota_password_set_prompt())
        .allow_empty_password(true)
        .interact()?;
    let sent = WifiSetup::send_bridge_password(&selected_port, &password, lang)?;
    let done = lang.bridge_password_sent(&sent, password.is_empty());
    println!("{} {}", "✔".green().bold(), done);
    Ok(())
}

fn cmd_ota(ip: &str, file: Option<PathBuf>, release: Option<String>, password: Option<String>, lang: CliLang) -> Result<()> {
    println!("{}", lang.ota_updating_to(ip).bold());

    let is_psram = flasher_ota::OtaFlasher::is_psram_device(ip);
    let bin_path = if let Some(f) = file {
        if let Ok(info) = board_probe::inspect_firmware_file(&f) {
            if !info.is_valid {
                println!("{}", lang.local_file_invalid().red().bold());
            } else if is_psram && !info.has_psram {
                println!("{}", lang.local_file_no_psram().yellow());
            } else if !is_psram && info.has_psram {
                println!("{}", lang.local_file_requires_psram().red().bold());
            } else if is_psram && info.has_psram {
                println!("{}", lang.local_file_psram_match().cyan());
            }
        }
        f
    } else {
        choose_or_download_firmware(false, release, is_psram, lang)?
    };

    // The bridge tells whether it asks for a password; it is then typed here, never stored.
    let password = match password {
        Some(p) => Some(p),
        None if OtaFlasher::password_is_set(ip) => Some(dialoguer::Password::new().with_prompt(lang.ota_password_prompt()).interact()?),
        None => None,
    };
    if let Some(p) = password.as_deref() {
        open_firenet_installer::http_auth::remember(ip, p);
    }
    OtaFlasher::flash_arduino_ota(ip, &bin_path, password.as_deref(), lang, |_pct, _msg| {})?;
    Ok(())
}

fn cmd_wifi_setup(port: Option<String>, lang: CliLang) -> Result<()> {
    let selected_port = choose_serial_port(port, lang)?;
    WifiSetup::prompt_and_configure(&selected_port, lang)
}

fn choose_serial_port(explicit: Option<String>, lang: CliLang) -> Result<String> {
    if let Some(p) = explicit {
        return Ok(p);
    }
    let ports = SerialFlasher::list_ports(lang)?;
    if ports.is_empty() {
        anyhow::bail!("{}\n{}", lang.no_serial_port_found(), lang.usb_native_hint().dimmed());
    }

    let port_items: Vec<String> = ports.iter()
        .map(|p| format!("{} - {}", p.port_name.cyan(), p.description))
        .collect();

    let idx = Select::new()
        .with_prompt(lang.select_serial_port())
        .items(&port_items)
        .default(0)
        .interact()?;

    Ok(ports[idx].port_name.clone())
}

fn interactive_ota(lang: CliLang) -> Result<()> {
    let mut found = NetworkScanner::probe_mdns_hosts(lang);
    if found.is_empty() {
        for prefix in NetworkScanner::detect_local_prefixes() {
            found.extend(NetworkScanner::scan_subnet(&prefix, lang));
            if !found.is_empty() { break; }
        }
    }

    let ip = if !found.is_empty() {
        let items: Vec<String> = found.iter()
            .map(|d| lang.dongle_summary(&d.ip, &d.stove_model, &d.firmware_version))
            .collect();
        let idx = Select::new()
            .with_prompt(lang.select_dongle_to_update())
            .items(&items)
            .default(0)
            .interact()?;
        found[idx].ip.clone()
    } else {
        dialoguer::Input::new()
            .with_prompt(lang.enter_ip_prompt())
            .interact_text()?
    };

    cmd_ota(&ip, None, None, None, lang)
}

fn choose_or_download_firmware(factory: bool, release_tag: Option<String>, psram: bool, lang: CliLang) -> Result<PathBuf> {
    let gh = GitHubClient::new(lang);
    let cache_dir = GitHubClient::cache_dir();
    std::fs::create_dir_all(&cache_dir)?;

    let rel = if let Some(tag) = release_tag {
        let releases = gh.list_releases()?;
        releases.into_iter().find(|r| r.tag_name == tag)
            .ok_or_else(|| anyhow::anyhow!(lang.release_not_found(&tag)))?
    } else {
        println!("{}", lang.fetching_releases().dimmed());
        let releases = gh.list_releases().unwrap_or_default();
        if releases.is_empty() {
            println!("{}", lang.no_releases_found().yellow());
            let path_str: String = dialoguer::Input::new()
                .with_prompt(lang.enter_bin_path_prompt())
                .interact_text()?;
            return Ok(PathBuf::from(path_str));
        }

        let items: Vec<String> = releases.iter().map(|r| {
            let label = if r.prerelease { lang.badge_prerelease() } else { lang.badge_stable() };
            format!("{} - {}{}", r.tag_name, r.name.as_deref().unwrap_or(""), label)
        }).collect();

        let idx = Select::new()
            .with_prompt(lang.choose_version_prompt())
            .items(&items)
            .default(0)
            .interact()?;
        releases[idx].clone()
    };

    let (asset, is_psram_fallback) = if factory {
        if psram && !rel.has_psram_factory() {
            (rel.factory_asset_for(false), true)
        } else {
            (rel.factory_asset_for(psram), false)
        }
    } else {
        if psram && !rel.has_psram_ota() {
            (rel.ota_asset_for(false), true)
        } else {
            (rel.ota_asset_for(psram), false)
        }
    };

    if is_psram_fallback {
        println!("{}", lang.no_psram_binary_warning().yellow());
    }

    let asset = match asset {
        Some(a) => a,
        None => {
            println!("{}", lang.no_binary_found().yellow());
            let path_str: String = dialoguer::Input::new()
                .with_prompt(lang.enter_bin_path_prompt())
                .interact_text()?;
            return Ok(PathBuf::from(path_str));
        }
    };

    let release_cache_dir = cache_dir.join(&rel.tag_name);
    let dest = release_cache_dir.join(&asset.name);
    if dest.exists() {
        if Confirm::new().with_prompt(lang.use_cached_prompt(&asset.name)).default(true).interact()? {
            return Ok(dest);
        }
    }

    println!("{}", lang.downloading_asset(&asset.name).cyan());
    let verified_dest = gh.download_and_verify_asset(&rel, asset)?;
    println!("{}", lang.verification_ok().green());
    Ok(verified_dest)
}

fn cmd_list_releases(lang: CliLang) -> Result<()> {
    let gh = GitHubClient::new(lang);
    println!("{}", lang.releases_title().bold());

    match gh.list_releases() {
        Ok(releases) if releases.is_empty() => {
            println!("{}", lang.no_releases_found().yellow());
        }
        Ok(releases) => {
            for r in releases {
                let badge = if r.prerelease { lang.badge_beta().yellow() } else { lang.badge_stable_tag().green() };
                println!("\n  {} {} - {}", badge, r.tag_name.bold(), r.name.unwrap_or_default());
                for a in r.assets {
                    let size_mb = a.size as f64 / (1024.0 * 1024.0);
                    println!("    • {} ({:.2} {})", a.name.dimmed(), size_mb, lang.megabyte_unit());
                }
            }
        }
        Err(e) => {
            println!("{} {}", "❌".red(), lang.github_unreachable(&e.to_string()));
        }
    }
    Ok(())
}

fn cmd_monitor(port: Option<String>, baud: u32, lang: CliLang) -> Result<()> {
    let selected_port = choose_serial_port(port, lang)?;
    WifiSetup::monitor_serial(&selected_port, baud, lang)
}


#[cfg(test)]
mod tests {
    use super::opens_window;

    #[test]
    fn window_is_the_default_on_windows_and_macos() {
        // (cli, gui, linux, has_display, over_ssh)
        assert!(opens_window(false, false, false, false, false));
    }

    #[test]
    fn linux_needs_a_display() {
        assert!(opens_window(false, false, true, true, false));
        assert!(!opens_window(false, false, true, false, false));
    }

    #[test]
    fn a_session_over_ssh_gets_the_menu() {
        assert!(!opens_window(false, false, false, false, true));
        assert!(!opens_window(false, false, true, true, true));
    }

    #[test]
    fn the_flags_decide() {
        assert!(!opens_window(true, false, false, false, false)); // --cli on Windows
        assert!(opens_window(false, true, true, false, false)); // --gui without a display: the user asked
        assert!(opens_window(false, true, false, false, true)); // --gui over SSH
        assert!(!opens_window(true, true, true, true, false)); // both: --cli wins
    }
}
