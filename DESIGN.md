---
version: alpha
name: Last Court
description: Match-board interface for a padel court released to competing groups, built on crisp court lines, court blue and one optic-ball accent.
omitted:
  - section: motion
    reason: No decorative motion is used; buttons and status changes use a 120ms ease-out press/opacity response.
colors:
  canvas: "#F4F6F1"
  surface: "#FFFFFF"
  ink: "#10212C"
  ink-muted: "#53646D"
  court: "#0F4C75"
  court-deep: "#082D45"
  court-tint: "#E3EEF4"
  ball: "#DDF247"
  ball-pressed: "#CADF35"
  line: "#D3DDD7"
  line-strong: "#A7B7B0"
  success: "#146C43"
  success-tint: "#E2F3EA"
  danger: "#B42318"
  danger-tint: "#FDE8E4"
typography:
  display:
    fontFamily: Archivo Black
    fontSize: 72px
    fontWeight: 400
    lineHeight: 0.94
  display-md:
    fontFamily: Archivo Black
    fontSize: 48px
    fontWeight: 400
    lineHeight: 0.98
  heading:
    fontFamily: Archivo Black
    fontSize: 32px
    fontWeight: 400
    lineHeight: 1.08
  title:
    fontFamily: Instrument Sans
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: Instrument Sans
    fontSize: 17px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Instrument Sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.45
  label:
    fontFamily: Instrument Sans
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.3
  mono:
    fontFamily: IBM Plex Mono
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
rounded:
  none: 0px
  sm: 2px
  base: 4px
  md: 8px
  full: 999px
components:
  page-shell:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
  match-board:
    backgroundColor: "{colors.court}"
    textColor: "{colors.surface}"
    rounded: "{rounded.base}"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.base}"
  button-primary:
    backgroundColor: "{colors.ball}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    typography: "{typography.body-sm}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    typography: "{typography.body-sm}"
  seat-open:
    backgroundColor: "{colors.court-tint}"
    textColor: "{colors.court}"
    rounded: "{rounded.base}"
  seat-filled:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
  seat-won:
    backgroundColor: "{colors.ball}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
  status-live:
    backgroundColor: "{colors.ball}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
---

## Overview

Last Court is a padel club's released-cancellation board. A venue prepares one cancellation. Groups can approve before the desk opens the slot. Only the winning group pays, and the original booker receives a club credit when the resale settles. The interface should feel like a club noticeboard crossed with a live match scorecard: flat court-blue panels, white court lines, one optic-ball accent, and clear numeric booking facts.

## Colors

The neutral canvas (`canvas`, `surface`, `ink`, `ink-muted`) carries most of the interface. Court blue (`court` on light pages, `court-deep` for board shadows and text on `ball`) identifies the match board and primary information surfaces. Optic ball yellow (`ball`, pressed `ball-pressed`) is the only accent and is reserved for the primary action in a view and for live/won states. `line` and `line-strong` draw court-like borders. `success` and `danger` are functional only and never decorative.

## Typography

`Archivo Black` is the scoreboard voice: hero, page titles and large court/time facts only. `Instrument Sans` carries navigation, body copy, labels, buttons and forms without uppercase eyebrow styling. `IBM Plex Mono` is restricted to ledger facts: addresses, hashes, memo values and balances. All numeric match facts use tabular numerals. Headline line length stays under 16 words and body text stays under 75 characters per line.

## Layout

The page shell is a single centered 1200px column with 16px side padding on phones and 32px from 768px up. The homepage opens on a live slot board rather than a marketing hero; on desktop the court diagram and slot facts share one horizontal board, and on mobile they stack with the slot facts first. Every page has one primary action visible at first viewport. Avoid three-column feature-card grids; sequences use horizontal steps separated by court-line rules.

## Shapes

Panels and buttons use crisp 4px corners (`rounded.base`), with 2px used only for small inline tags. Status pills use full rounding. No card elevation or blur; hierarchy comes from flat color blocks, 1px borders and spacing.

## Components

- `match-board` is the memorable surface: a court-blue block containing crisp white court lines, slot facts and the two-group race state.
- `panel` groups a single task (a group, a receipt, a form section) and never nests inside another panel without a clear section break.
- `button-primary` is the only ball-yellow filled button per view. Secondary actions use `button-secondary`; destructive actions require an explicit confirmation step.
- `seat-open` is a dashed or lighter court-tint slot waiting for a player; `seat-filled` shows a joined player; `seat-won` marks the winning group.

- On the cancellation board, pair approval status with the player’s exact share and expiry. Keep the original booker’s credit visible throughout. Mark it issued only after checking the balance.
- Separate player approval from the desk’s release action. State that Stellar determines the winner and click order gives no priority.
- Use the shared line color for panel borders and the stronger line for secondary buttons and unfilled seats. Use the deep court edge around the match board.

## Do's and Don'ts

- Do label test XLM as free test money worth nothing, in persistent proximity to any amount.
- Do show the losing group's zero debit and a link to the ledger receipt after a race.
- Don't use gradients, glows, glassmorphism, purple, or soft floating drop shadows.
- Don't put transaction hashes or wallet addresses in headline typography; keep them in the mono style inside receipts and details.
- Don't call the product a wallet, bank, escrow or investment; call it a released court slot and a group payment.
