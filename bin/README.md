# bin

GB looks here for the programs that make downloads work:

- `yt-dlp.exe` - https://github.com/yt-dlp/yt-dlp/releases
- `ffmpeg.exe` and `ffprobe.exe` - https://www.gyan.dev/ffmpeg/builds (the `bin` files from the essentials build)

This folder is kept in the repository so it exists after a clone and inside the packaged app. The binaries themselves are not committed: they are large, they change often, and each has its own licence (yt-dlp is Unlicense, FFmpeg is LGPL-2.1+ or GPLv2+ depending on the build).

Without them GB still runs. It shows a clear message when a download needs them.
