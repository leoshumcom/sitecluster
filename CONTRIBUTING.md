# Contributing

Read [`AGENTS.md`](./AGENTS.md) before changing anything. It defines the immutable invariants, module responsibilities, and the verification gate.

## Local setup

```bash
npm install
npm test        # 36 tests, isolated temp databases
npm run verify  # invariants + full test suite
```

## Working on a change

1. Branch from `main`: `git checkout -b agent/<your-name>/<short-topic>`.
2. Keep changes inside the relevant module. Do not add runtime dependencies (`sharp` is the sole exception).
3. If your change touches HTML budgets, similarity thresholds, locale locking, fact checking, or image recipes, add a test in `tests/`.
4. Run `npm run verify` and paste the result in your PR.
5. Never commit `data/`, `.env`, `private/`, or any real token, password, or domain.

## Isolated runtime

Run a separate instance so you never touch production data:

```bash
CLUSTER_DATA_DIR=".agent/<your-name>/data" PORT=8791 npm start
```

## Reporting issues

Include the Node.js version, the API path or CLI command, expected vs actual behaviour, and a minimal repro. Do not attach real API tokens or customer data.

## License

By contributing you agree that your contribution is licensed under [Apache-2.0](./LICENSE).
