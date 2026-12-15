import { useEffect } from "react";

import { listen } from "@tauri-apps/api/event";

import { newChat, sendChat, stopChat } from "../lib/chatMd/chatFlow";
import { useAuthStore } from "../state/authStore";
import { useUIStore, type ViewMode } from "../state/uiStore";

// A Record keyed by ViewMode (rather than an array) makes the compiler
// flag this table whenever a view mode is added or removed.
const VIEW_MODES: Readonly<Record<ViewMode, true>> = {
  home: true,
  journal: true,
  notes: true,
  calendar: true,
  search: true,
  tags: true,
  sync: true,
};

function isViewMode(value: unknown): value is ViewMode {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(VIEW_MODES, value)
  );
}

/**
 * Bridges native application-menu clicks to in-app store actions. Mounted
 * once at the app root. The menu owns the global keyboard shortcuts
 * (accelerators), so each click/shortcut arrives here as a `menu:*`
 * event:
 *   - `menu:view` (payload = mode) → Home (Cmd+0) or a panel (Cmd+1..6:
 *     journal, notes, calendar, search, tags, sync)
 *   - `menu:command-palette` → open the palette (Cmd+P)
 *   - `menu:ai-chat-send` → chat: send the open note (Cmd+J)
 *   - `menu:ai-new-chat` → new chat note (Shift+Cmd+J)
 *   - `menu:ai-select-model` → model picker
 *   - `menu:ai-stop` → stop the streaming reply
 *   - `menu:toggle-edit` → switch between the viewer and the selected
 *     Markdown or block editor (Shift+Cmd+E)
 *   - `menu:settings` → open the settings modal (Cmd+,)
 *   - `menu:new-note` / `menu:new-folder` → Notes panel prompts (Cmd+N /
 *     Shift+Cmd+N)
 *   - `menu:import-evernote` → Settings import flow
 *   - `menu:import-supernote` → Settings import flow (Supernote)
 *   - `menu:open-supernote` → Supernote viewer (file picker)
 */
export function useMenuEvents(): void {
  useEffect(() => {
    const ui = () => useUIStore.getState();
    function whenAccessible<T>(handler: (event: T) => void): (event: T) => void {
      return (event) => {
        const { token, session, busy } = useAuthStore.getState();
        if (token !== null && session !== null && busy === null) handler(event);
      };
    }
    const subscriptions = [
      listen<unknown>("menu:view", whenAccessible((e) => {
        if (isViewMode(e.payload)) ui().setViewMode(e.payload);
      })),
      listen("menu:command-palette", whenAccessible(() => ui().setCommandPaletteOpen(true))),
      listen("menu:ai-chat-send", whenAccessible(() => void sendChat())),
      listen("menu:ai-new-chat", whenAccessible(() => void newChat())),
      listen("menu:ai-select-model", whenAccessible(() => ui().setModelPickerOpen(true))),
      listen("menu:ai-stop", whenAccessible(() => stopChat())),
      listen("menu:toggle-edit", whenAccessible(() => ui().toggleEditorMode())),
      listen("menu:settings", whenAccessible(() => ui().setSettingsOpen(true))),
      listen("menu:new-note", whenAccessible(() => ui().requestNewNote())),
      listen("menu:new-folder", whenAccessible(() => ui().requestNewFolder())),
      listen("menu:import-evernote", whenAccessible(() => ui().requestEvernoteImport())),
      listen("menu:import-supernote", whenAccessible(() => ui().requestSupernoteImport())),
      listen("menu:open-supernote", whenAccessible(() => ui().requestSupernoteOpen())),
    ];
    return () => {
      for (const sub of subscriptions) void sub.then((un) => un());
    };
  }, []);
}
