# Setup & Safe GitHub Publishing Guide — `dhanush-m-c/dhanush-m-c`

## 1. Preserved Backup

Your previous live GitHub profile README is preserved at `README.backup.md`.

## 2. Final Polished Sections & Assets

1. **Hero**: `assets/hero-intro.svg`, `assets/hero-workstation-top.svg`, de-dithered `2.5×` HiDPI `assets/dhanush-natural.gif` (`1650×1252`, `4.29 MB`, `195` frames rendered at balanced `600px`) with `4K`-width `assets/dhanush-workstation.png` (`3840×2915`, `3.83 MB`) static fallback via `<picture>`, `assets/hero-workstation-bottom.svg`.
2. **ASCII Portrait + Neofetch Terminal**: `assets/portrait-top.svg`, full native `1254×1254` square `1:1` progressive top-to-bottom reveal animation `assets/ascii-portrait.gif` (`2.83 MB`, zero-dither monochrome + cyan brackets from `1254×1254` source) with `assets/ascii-portrait.png` (`1254×1254`) static fallback inside `<picture>`, `assets/portrait-scanline.svg`, `assets/neofetch-terminal.svg`.
3. **About Me**: Centered `Inter` copy + `assets/about-statement.svg`.
4. **Current Focus**: Four aligned `width="204"` cards (`assets/focus-*.svg`).
5. **Tech Stack**: `29` uniform `48×48` official tiles (`assets/tech/*.svg`).
6. **Live GitHub Telemetry & Contribution Streak**: `assets/github-stats.svg`, `assets/github-languages.svg`, and the 3-column `assets/github-streak.svg` (Total Contributions, Current Streak with cyan progress ring, Longest Streak) synced every 12 hours from multi-year GitHub contribution data via `.github/workflows/update-stats.yml` and `.github/scripts/update-stats.mjs` (displaying `N/A` if verification fails).
7. **GitHub Contribution Snake**: `assets/github-contribution-grid-snake-dark.svg` framed via `.github/scripts/frame-snake.mjs` inside `.github/workflows/snake.yml`.
8. **Favorite Quote**: Original editorial serif quote (`assets/favorite-quotes.svg`).
9. **Let's Connect**: Clickable GitHub, LinkedIn, and `mailto:dhanushmc14@gmail.com` (`assets/social/*.svg`).
10. **Closing Signature**: Centered 3-line signature (`assets/closing-signature.svg`).

## 3. Safe Publishing to `https://github.com/dhanush-m-c/dhanush-m-c.git`

> **Remote Safety Warning:** Do NOT run `git push` inside `c:\Users\dhanu\OneDrive\Desktop\git profile` because its `.git` remote is `https://github.com/dhanush-m-c/daily-coding-tracker.git`.

To publish cleanly to `dhanush-m-c/dhanush-m-c`:

```powershell
git clone https://github.com/dhanush-m-c/dhanush-m-c.git "$env:USERPROFILE\Desktop\dhanush-m-c-publish"
cd "$env:USERPROFILE\Desktop\dhanush-m-c-publish"
git remote -v   # Must show https://github.com/dhanush-m-c/dhanush-m-c.git

Copy-Item "README.md" "README.backup.md" -Force
Remove-Item "assets" -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item "C:\Users\dhanu\OneDrive\Desktop\git profile\README.md" ".\README.md" -Force
Copy-Item "C:\Users\dhanu\OneDrive\Desktop\git profile\assets" ".\assets" -Recurse -Force
Copy-Item "C:\Users\dhanu\OneDrive\Desktop\git profile\.github" ".\.github" -Recurse -Force

git status
git add README.md README.backup.md assets .github
git commit -m "feat: polished unified GitHub profile identity"
git push origin main
```