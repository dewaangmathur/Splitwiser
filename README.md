# Splitwiserrr

Split group expenses, settle up with a short list of payments, and tick payments off as they happen.

```
index.html             The page. Open it, or deploy the repo root as a static site (no build step)
css/                   base, home, sessions, editor, settle, results, responsive (loaded in that order)
js/core/               The maths. Never touches the page
  utils.js               Escaping, paise, dates
  settlement.js          Balances, guardians, blocked payments, who pays whom
  ledger.js              Ticked payments, combining sessions, change descriptions
js/calculator/         The form for one session
  form.js                Members, expense groups, debts, loading and saving the form
  restrictions.js        Payment Restrictions window
js/app/                Everything around the calculator
  store.js               Firebase: live sync, offline queue, logs
  account.js             One name and password for the same sessions on every device
  history.js             History screen
  results.js             Results page and copy as text
  export.js              Image and PDF downloads
  effects.js             Money map and animations
  home.js                Home screen: overview, cards, and lines between them
  folders.js             Folders of sessions on the home screen
  combined.js            Saved combined settlements, All settled, archive
  sessions.js            Autosave, Settle up, People, moving between screens
  theme.js               Light and dark themes (loaded first)
assets/                Images the page uses
cli/split.py           Command-line version
archive/               Old files nothing uses any more
tests/                 Automated tests
database.rules.json    Firebase rules. Paste into Realtime Database → Rules
```

## Tests

```
node --test
python3 -m unittest discover tests
```

## Branches

Feature branches → `dev` → `main`. Netlify deploys `main`.
