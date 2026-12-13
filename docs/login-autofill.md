# Sign-in form and password-manager autofill

Problem: on an iPhone home-screen (standalone) PWA using the **Bitwarden iOS AutoFill provider**, only the password was filled; the email/username was not offered. The saved login exists and the password field was detected.

**Not tested here.** The sandbox has no iOS, no Safari/WebKit on iOS and no Bitwarden; Playwright/Chromium only checks the markup and the app logic. Whether the change below fixes the Bitwarden behaviour is a hypothesis to be confirmed on the phone (checklist at the end).

## Sources actually read

Only these pages could be fetched (the session's network allowlist blocked bitwarden.com, community.bitwarden.com, web.dev, developer.mozilla.org, webkit.org, chromium.org; they would have to be allowed to read them).

* https://developer.apple.com/forums/thread/723788 : "Only username autofill on webview": symptom report (autofill fills a username only when a password field is also present; Safari works, a WebView does not). **0 replies**, so no diagnosis. Useful only as evidence that the page-level heuristics decide.
* https://github.com/bitwarden/ios/issues/2170 and https://github.com/bitwarden/ios/issues/2233 : Bitwarden iOS reports about **Chrome on iOS** leaving fields empty after a fill until tapped (Chrome address bar at the bottom, Face ID, multiple matching entries); maintainers confirmed one as a bug, no statement on field detection. Not the same symptom as ours (we use the Home Screen app, not Chrome), shown for completeness.
* https://raw.githubusercontent.com/bitwarden/ios/main/README.md : build instructions only, nothing on detection.
* https://developer.apple.com/documentation/security/password_autofill/enabling_password_autofill_on_an_html_input_element, https://developer.apple.com/documentation/security/password_autofill and https://developer.apple.com/documentation/authenticationservices/ascredentialproviderviewcontroller : the fetch returned **only the page titles**, not the content. Everything attributed to Apple below is from general knowledge, **unverified** here.
* A web search (result titles/snippets only, pages not read) pointed to Bitwarden's iOS help page and forum threads saying split logins (username and password on separate screens) and custom fields are not supported by mobile autofill. **Unverified**: I could not open them. Our form is a single-screen login, so this does not apply.

## What follows from that (and what is only background knowledge)

* With the iOS AutoFill framework, the **system (WebKit) decides which fields get filled**; the extension only returns a username + password pair (general knowledge about `ASCredentialProviderViewController`, unverified by a fetched page). So "password filled, username not" means WebKit classified the password field but not the text input as the username of the same form.
* Commonly cited causes (all **unverified here**, from general knowledge): the username field is not directly before the password field in the same `<form>`; wrong/missing `autocomplete` tokens; the form is injected by JavaScript after load or re-rendered while the user interacts (the fields are replaced); the form sits in an `aria-modal` overlay that is rebuilt; extra inputs or a second submit/"create account" button inside the form; more than one password form on the page; `required`/`minlength` on the username.
* Standalone PWAs on iOS do not show the "Save Password" prompt reliably and keep separate storage from Safari (general knowledge, **unverified**). Workarounds people use (a real or hidden-iframe form submit, History API navigation after login to trigger the credential-save heuristic) are not applied here: signing in does a `fetch`, nothing navigates, and the owner already has the credential saved in Bitwarden. If saving ever matters, add the credential in the Bitwarden app by hand.

## What was changed (based on the above; none of it proven on a device)

The old form was built by JS every time the progress sheet opened, inside the scrolling progress dialog, next to Sync buttons, with a mode-toggle button in the same form, `type=text`, and `required`/`minlength` attributes. Now:

* A **static** `<form id="sync-form" method="post" action="#" autocomplete="on">` in `index.html` and `fr/index.html`, in its own sheet `#signin` (`role=dialog`), shown on demand by the "Sign in" button under Sync. It is never rebuilt, so the elements stay the same nodes between fill and submit.
* Exactly: `<label for=sync-email>` + `<input id=sync-email name=username type=email autocomplete=username autocapitalize=none>` immediately followed by `<label for=sync-password>` + `<input id=sync-password name=password type=password autocomplete=current-password>` and one `<button type=submit>`. No other inputs, no second button inside the form, no `required`/`minlength` (JS validates), no placeholder-only labels.
* The "Create an account instead" button and the message line are **outside** the form. Create mode only switches the password's `autocomplete` to `new-password` and the button text.
* It is the **only** form and the only password field on the page; with sync not configured the whole sheet is removed from the DOM.
* The username field is now `type=email` (it was `text`). That is the common recommendation, but I could not verify which of the two Bitwarden handles better; if the email still is not filled, switch it back to `type=text` (nothing else depends on it).
* The app no longer remembers the email (the `<key>.email` entry and its test are gone); the form is never prefilled.

The e2e test `sign-in form: static standard login markup...` asserts the structure (label-for, tokens, one password form, inputs inside the form, username immediately before password, one button inside, mode button outside, served in the HTML).

## Manual checks on the phone

1. Delete the Home Screen app and re-add it (or reopen it after the update; bumped cache `pasado-*-v20`), progress sheet, Sync, **Sign in**: does Bitwarden offer the login on the **email** field and fill both fields?
2. If only the password fills: (a) tap the email field first and look at the QuickType bar; (b) try the same page in Safari (not standalone) to separate "PWA" from "markup"; (c) switch `type=email` to `type=text` in the two index.html files; (d) check the Bitwarden entry's URI/match detection is for this host and that Settings, Passwords, Password Options lists Bitwarden as the AutoFill source.
3. Sign in once in the Spanish app, open the French app from the menu: it should already be signed in (shared session). Close and reopen both after a day: still signed in.
4. Airplane mode for a day, then open: still signed in, progress syncs when online.
