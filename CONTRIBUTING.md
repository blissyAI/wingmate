# How changes land

1. **One feature = one pull request.** Each item in [ROADMAP.md](ROADMAP.md) is sized to be a single small PR that can be reviewed in a few minutes.
2. **Nothing is pushed straight to `main`.** Every change goes through a PR, and the owner reviews and merges PRs at the end of each day.
3. **CI must be green**: syntax check, unit tests, and a build of the macOS audio helper.
4. **Branch names:** `feat/<short-name>`, `fix/<short-name>`, `docs/<short-name>`.
5. **PR title:** the roadmap item, in plain words ("Push-to-talk with a held key").
6. **Tick the roadmap item** in the same PR.

Target pace: about 10 PRs a day, about 100 a month.
