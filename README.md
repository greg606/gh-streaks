# GH Streaks

A tiny, single-file static web app that shows your GitHub commit and contribution streaks: current streak, longest streak, total contributions in the last year, and a GitHub-style contribution heatmap.

No build step, no dependencies, no framework. It's just `index.html` with inline CSS and JS.

## Usage

Open `index.html` directly in a browser, or visit the hosted version at:

https://greg606.github.io/gh-streaks/

Enter a GitHub username (defaults to `greg606`) and click "Check streak" (or press Enter). You can also pass a username via the URL, e.g. `?user=octocat`. The last-used username is remembered in your browser's local storage.

## Data source

Contribution data comes from the public, CORS-enabled [jogruber github-contributions-api](https://github.com/jogruber/github-contributions-api).

## How streaks are computed

Starting from today (or yesterday if today has no contributions yet, so the streak isn't broken by an in-progress day), the app walks backward day by day counting consecutive days with at least one contribution; the longest streak is the longest such run found anywhere in the user's full contribution history.
