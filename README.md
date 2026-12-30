# FeedMixer

A finite daily mix of videos, shorts, articles and posts, ranked by an algorithm you can see and change. It needs no logins, no API keys and no paid services.

## How it works

1. **Collector** (`collector/`) runs on a schedule in GitHub Actions. It reads public feeds, translates Chinese and Russian titles to English, and turns each post into a vector with small open models. It writes `app/data/feed.json`.
2. **App** (`app/`) is a static site you can install on a phone or PC. All ranking happens in the browser (`app/rank.js`), so your interests, votes and saved posts never leave the device.

## Run it locally

```
npm install
npm run collect   # about 7 minutes the first time, mostly model downloads and translation
npm run serve     # http://localhost:4173
npm test
```

## Change what it collects

- In the app, open Sources and paste a link, or share a link to FeedMixer on Android. This opens a GitHub issue; `add-source.yml` checks it, updates the config and starts a collection. Only the repository owner's requests count.
- `config/sources.json`: YouTube channel IDs, RSS feeds, public Telegram channels, Mastodon tags, Bluesky and Hacker News searches. Add `"made": "human"` to a source you trust to be human-made.
- `config/topics.json`: the starting topics. Strengths can also be changed in the app.

## The score

Each post's score is a plain sum, shown under "Why this?": best topic match × strength, 35% of the second-best topic, similarity to posts you voted on, newness, and a penalty for clickbait or promos. The daily mix then applies your format shares, allows at most three posts per source, and avoids near-duplicates.

## Sync

Interests, votes, saved posts and the day's mix are kept in `state.json` in a private repository, `feedmixer-sync`. Each device connects with its own fine-grained GitHub key that can only open that repository. The key stays on the device and is never exported. Every entry carries the time it changed and the newer one wins (`app/sync.js`).

## Limits

- **AI or human** labels rely on creators' own disclosures and on sources marked by hand. Most posts are "unknown".
- **Translations** are rough, so the original title is always shown.
- **Instagram, X, Xiaohongshu, Douyin, Weibo and Bilibili** are not collected: they need a login, block automated readers, cost money or are blocked in India.
- **Sync keys** last up to a year, then GitHub stops accepting them and each device needs a new one.

## Android app

`npm run android` builds `android/build/FeedMixer.apk`; add `-- --install` to put it on a phone connected with USB debugging. It bundles the site and the latest local feed, then uses the published feed whenever that is newer. Set `ANDROID_TOOLS` to a folder with JDK 17, platform-tools, build-tools 34 and platform 34 unzipped. The signing key is created in `.local/android-key/`; back it up, because updates need the same key.

## Publish

`.github/workflows/feed.yml` collects and deploys to GitHub Pages every six hours. In the repository settings, set Pages > Source to "GitHub Actions".
