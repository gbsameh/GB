# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through GitHub: on this repository open the **Security** tab and choose **Report a vulnerability**. That opens a private advisory only the maintainers can see, and the conversation stays there until a fix ships.

If you cannot use that form, write to `<YOUR EMAIL HERE>` with `GB security` in the subject.

Please include:

- what the problem is and what an attacker could do with it;
- the version or commit you tested, and your operating system;
- the steps to reproduce, or a small proof of concept;
- any page or file needed to trigger it, if it is safe to share.

## What to expect

- An acknowledgement that the report arrived, usually within a few days.
- An assessment of severity and a rough plan, or an honest "this is not a vulnerability and here is why".
- Credit in the advisory when a fix ships, unless you prefer to stay anonymous.

## Scope

In scope:

- the application code in `src/`;
- the preload bridge between renderers and the main process;
- the shielding and download logic, including how a page URL reaches yt-dlp;
- the update path: what the app downloads, how it verifies it, and when it installs;
- anything that lets a web page read files, run code outside its own renderer, or reach the user's data without their action.

Out of scope:

- vulnerabilities in Electron, Chromium or a dependency that are already reported upstream, unless GB's own configuration makes them worse;
- the absence of a feature that was never claimed (extension support, sync);
- problems that need the attacker to already have code execution on the machine;
- reports produced only by an automated scanner without a working reproduction.

## Supported versions

This is a single-branch project. Fixes land on `main`, and there are no maintained release branches. If you run an old build, update to the latest release before reporting.
