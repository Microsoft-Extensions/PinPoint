# Security Policy

## Supported versions

Only the latest version published on the Visual Studio Marketplace receives security fixes. Update the
extension before reporting.

## Reporting a vulnerability

Report privately through GitHub: open the repository's **Security** tab and choose **Report a
vulnerability**. Do not open a public issue, discussion, or pull request for a security problem.

Include the PinPoint and VS Code versions, your OS, the steps to reproduce, and what an attacker gains.
Expect an acknowledgement within a week. A fix ships as a patch release, and the advisory is published
once users can update.

## Scope

PinPoint reads `.git/HEAD` and workspace files to track pins, stores pins in VS Code's workspace state,
and has no runtime dependencies. It never executes workspace code, runs `git`, or makes network
requests. In scope:

- Anything that makes PinPoint execute code, write outside its workspace state, or send data off the
  machine.
- Crafted `.git` contents or workspace files that crash the extension host or corrupt stored pins.

Out of scope: vulnerabilities in VS Code itself (report them to Microsoft) and issues that need an
attacker who can already modify your extensions or user settings.
