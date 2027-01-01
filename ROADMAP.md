# Roadmap

**GitCade is a showcase for open-source, AI-made browser games, where every game can be
remixed and every remix credits its original.** This page says what comes next and in what
order. [DESIGN.md](./DESIGN.md) says why.

## What works today

- Publish a game made with any engine by pasting a public GitHub repo link.
- Play it in a locked-down frame, with saves kept per game and per branch.
- Fork it. The fork keeps everyone the original credits and links back to it.
- See a game's family tree, compare two versions side by side, and count plays.
- For games on the GitCade engine: remix by swapping parts, `gitcade playtest`, exact replays.

It runs locally. It is not online yet.

## First: a front end worth showing

- [ ] **A new front end, built from nothing,** in `frontend/`. ChatGPT builds it; Claude builds what it
      needs behind it ([AGENTS.md](./AGENTS.md)).
- [ ] **Games fill the screen,** with a full-screen mode. Ours draw in a fixed 800-pixel box today.
- [ ] **Every game shows itself:** a picture and a short gameplay clip on its card, captured
      automatically when it is built, or supplied by its author.
- [ ] **An HTTP route for every page.** Most pages read the database directly, so no other front end
      could be built on this backend.

## 1. Before anyone outside is invited

- [ ] **Settle the name.** Git's trademark policy does not allow "Git" as part of another
      product's name. The join tag and the badge below end up in other people's repos, where a
      later rename cannot reach them, so neither ships before this is decided.
- [ ] **Require a stated license.** A `game.json` without one is silently treated as MIT. Publishing
      must refuse it instead, check it against the repo's license file, and show it on the game page.
- [ ] **Add license files to our own repos.** This repo and the seed games state a license only in
      prose or `game.json`.
- [ ] **Take-down.** An owner can unpublish their game, and anyone can report one.
- [ ] **Show remixes.** The home page lists originals only, which hides the thing the site is for.

## 2. Join by tag

- [ ] **Tag to join.** A repo with our topic and a valid `game.json` is found and published without
      its owner visiting the site. The tag is the owner's consent; an untagged repo is never hosted.
- [ ] **Leave by untagging.** Removing the topic takes the game down.
- [ ] **"Play and remix" badge** for a game's own README, linking to its page.

## 3. Ranking

- [ ] **Read stars and forks from GitHub** for every game, on a schedule.
- [ ] **Rank by momentum, not totals:** stars gained this week, remixes, and time played, with a
      separate shelf for new games. Most browser-game repos have no stars, so totals would leave
      them tied at zero under the same few leaders.
- [ ] **A star button** that stars the repo on GitHub as the signed-in user, and only when they press it.
- [ ] **Resist cheating:** weigh players who stay over raw counts, and ignore sudden bursts.

## 4. Go online

- [ ] Host the site, build worker and storage as [infra/README.md](./infra/README.md) lays out.
- [ ] Launch with a small set of games worth remixing, including some not made by us.
- [ ] Invite developers where they already gather, such as game jams and community channels. GitHub's
      rules forbid using its data to send unsolicited email.

**The test:** within a month of inviting people, about ten strangers publish or remix something. If
they do not, stop and rethink before building section 5.

## 5. Community, once people come back

- [ ] Creator profiles with their games, remixes, and remixes of their games.
- [ ] Follow a creator or a game, and hear about new remixes.
- [ ] Comments on games.

## 6. Money, once there is an audience

In the order they look workable: sponsored game jams, supporter memberships, tips to creators with a
small cut. Selling the games themselves is not a plan, because they are open source. Ranking is never
for sale, and stars are never a condition of a prize: GitHub's policies bar engagement bought with
rewards.

## The engine

`@gitcade/sdk` and `@gitcade/library` stay maintained for games that need exact replays, ghost races
or provable scores. They are one way to make a game here, not the reason to come. Engine gaps are
logged in [games/ENGINE-ROADMAP.md](./games/ENGINE-ROADMAP.md).

## Not planned

Online multiplayer, a 3D engine of our own, app-store builds, and hosting games whose owners have not
asked to be here.
