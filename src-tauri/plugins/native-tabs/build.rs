const COMMANDS: &[&str] = &[
    "show",
    "set_selected",
    "set_hidden",
    "set_badge",
    "set_accessory",
    "set_tint",
    "set_ground",
    "place_button",
    "remove_button",
    "set_bar",
    "haptic",
    "confirm",
    "pick_date",
    "place_field",
    "focus_field",
    "remove_field",
    "set_toasts",
    "pick_attachments",
    "pick_contact",
    "contacts_access",
    "search_contacts",
    "get_contacts",
    "notify_access",
    "set_reminder",
    "show_shortcuts",
    "register_listener",
    "remove_listener",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
