# Credentials: where Claude gets them (since 2026-12-08)

Same file in every repo; canonical copy in `CLAUDE CODE/.claude/rules/`. Tool and docs: `CLAUDE CODE/domains/ops/credentials/`. ClickUp 1dfqjx6wgxf, approved by Luis 12/8.

1. **Values live in the macOS Keychain, read through `creds`.** Do not ask Luis or Cris to paste a password, token or key into chat, ClickUp, a file or a command. `creds list` shows what is stored on this Mac.
2. **API calls:** `creds run <svc> -- sh -c '... $VAR ...'`. Env var names come from `creds list` / `services.json`. Never write a literal key in a command: a hook blocks it, and an approved command gets copied in plain text into the permissions list.
3. **Web logins:** Playwright MCP starts already signed in from `~/.trellis-sessions/claude-state.json`. If a page shows a login screen, run `creds login <svc>`, then `browser_close` and navigate again. Exit 6 (captcha or a code it cannot read): run `creds login <svc> --headed` yourself (run it in the background); a Chrome window opens with the form already filled, and you tell the human in one line: "LOGIN NEEDED: finish the <svc> login in the Chrome window that just opened." It waits up to 5 minutes and saves the session.
4. **Missing value (exit 4):** run `creds set <svc> <field> --dialog` yourself. A macOS popup with a hidden field opens on the screen; tell the human in one line to type the value there. It goes straight to Keychain and never passes through the chat. A new service gets an entry in `services.json` (names and selectors only, never values).
5. **Never:** `creds get` or `security find-generic-password -w` (blocked under Claude), printing env vars, reading `.env` values into chat, copying session files into a repo, Drive or chat. Banks and finance apps (Chase, Relay, Found, Privacy.com) stay a human handoff.
6. **New Mac:** run `domains/ops/credentials/install.sh` from the CLAUDE CODE repo, then `creds import <bundle.age>`.
