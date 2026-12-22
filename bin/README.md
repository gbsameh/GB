# bin

This folder is optional.

GB downloads `yt-dlp.exe`, `ffmpeg.exe` and `ffprobe.exe` by itself on first run, verifies them against the publisher's SHA-256 checksums, and keeps them in `%APPDATA%\GB\tools`.

If you would rather manage the files yourself, put them here instead and GB uses these copies. That also works on a machine whose only way out is a proxy you control.

Sources:
- yt-dlp - https://github.com/yt-dlp/yt-dlp/releases (Unlicense)
- FFmpeg - https://github.com/BtbN/FFmpeg-Builds (LGPL-2.1+ / GPLv2+, depending on the build)
