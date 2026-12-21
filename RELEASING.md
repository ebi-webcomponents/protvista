# Releasing 4.x

This branch, `v4`, is the 4.x line of ProtVista. It gets maintenance fixes only (no new features), for existing integrations. The current line, 5.x, releases from `main`: see [RELEASING.md on `main`](https://github.com/ebi-webcomponents/protvista/blob/main/RELEASING.md).

A 4.x release publishes to the npm **`legacy-v4`** dist-tag: package.json sets `"publishConfig": { "tag": "legacy-v4" }`, so a publish from this branch never takes `latest` from 5.x. 4.x stays installable as `protvista-uniprot@4`.

Publish from a machine with npm auth (`npm login`): the sandbox and CI GitHub credentials do **not** cover npm. Always use **`npm publish`**, never `pnpm publish`, which applies its own git checks and republish rules on top of npm's.

## Cutting a 4.x release

`v4` has no `prepack` and no publish gate, so build and test by hand.

1. Open a pull request into `v4` with the fix and the version bump (`npm version patch --no-git-tag-version`, for example 4.9.6 to 4.9.7).
2. After it merges, publish:

```bash
git checkout v4 && git pull
npm login                                   # if not already authed
rm -rf node_modules dist && pnpm install --frozen-lockfile
pnpm test                                   # no publish gate on v4: run it yourself
pnpm build                                  # required: v4 has no prepack
npm publish --dry-run                       # inspect the tarball
npm publish                                 # -> legacy-v4 (publishConfig.tag)
npm dist-tag ls protvista-uniprot           # expect latest: 5.x, legacy-v4: 4.9.7
git tag -a v4.9.7 -m "v4.9.7" && git push origin v4.9.7
```

A GitHub release for a 4.x tag is optional. If you cut one, its notes must carry the funding acknowledgement, word for word:

> This work was supported by the Research Software Maintenance Fund, managed by the Software Sustainability Institute and funded by UKRI grant reference AH/Z000114/1.
