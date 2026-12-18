# Advisory Board mid-project review, 10 November 2026

This is the public summary of the ProtVista Advisory Board's mid-project review, as set out in sections 7 and 8 of the [Terms of Reference](../ADVISORY_BOARD_TOR.md). It records what was presented, what the Board advised, and what we will and will not change. The full notes are kept private, and Board members are referred to by role, not by name.

The review was part of the Research Software Maintenance Fund project, which runs from February 2026 to January 2027 (see the [roadmap](../ROADMAP.md)). It was planned for October and held early in Q4.

## Who took part

- The Board has three members: a member of the UniProt Consortium leadership, a representative of a major user community (Open Targets), and a member of the Mol* team.
- All three members attended and gave input.
- The ProtVista team presented.

## What we presented

Progress against the Q1–Q3 workplan:

- **Q1:** the Advisory Board, the Outputs Management Plan, the Code of Conduct and contributor guide, the [architecture audit](../docs/architecture-audit.md), a dependency security audit, the configuration schema, and Canvas rendering for variants.
- **Q2:** configuration-driven loading from YAML or JSON, users' own data (CSV, TSV, JSON or BED), Customize mode, the playground, the Starter Kit, the documentation site and a pre-recorded webinar.
- **Q3:**
  - three more 5.0.0 beta releases (beta.3 to beta.5), making five public betas from 30 July to 6 October;
  - test coverage up from about 10% to 95% ([coverage report](../docs/program/coverage-report.md));
  - the [complexity report](../docs/program/complexity-report.md);
  - a WCAG 2.2 AA [accessibility audit](../docs/accessibility-audit.md), with 18 issues filed (#416–#433);
  - the [October hackathon](../docs/src/content/docs/blog/hackathon-october-2026.md): 24 merged pull requests from 8 contributors.
- **Adoption and community figures:** the [ecosystem table](../docs/program/ecosystem.md), npm downloads, citations and survey results.
- **The Q4 plan.**

## What the Board advised, and our response

| Advice | Our response | Tracked in |
|---|---|---|
| The interface looks dated, and a more modern look would help adoption. Specifically: hover tooltips, a way to clear the selection highlight without reloading, more modern shapes and icons, and possibly a dark theme alongside the light one. | Agreed. We will prioritise UI polish alongside the production release, and hold a dedicated UI/UX session with the Board member who raised it. | UI/UX issue; #391 |
| Fix the failures found by the accessibility audit (text alternatives, a keyboard route to tooltips, zooming, a variant palette that is safe for red–green colour blindness), and test with a screen reader. | Agreed. Many of the fixes are in the upstream Nightingale components, so some need coordinated changes there. | #382; #416–#433 |
| Caption the webinar. | Agreed, and extended: once ProtVista 5 is live on the UniProt website, we will run a live webinar with Q&A through EMBL-EBI Training in January 2027. It will be recorded and captioned, with a short feedback survey. | Webinar issue |
| Ship ProtVista 5 on the UniProt website and promote it there. | Agreed. The release is planned for December 2026. It will be announced in a blog post for UniProt users and on UniProt's LinkedIn. | UniProt release issue |
| Split the main component into smaller modules so it is easier to maintain. | Agreed. | Refactoring issue |
| Raise the CI coverage minimums towards current coverage, so that coverage cannot slip unnoticed. | Agreed. | Coverage issue |
| Let users add their own data (e.g. a CSV file) from within the viewer, alongside UniProt data. | Agreed. At the moment this needs a configuration file. | Own-data issue |
| Offer branding and attribution options, such as a UniProt logo, for when ProtVista is used on other sites. | Agreed. | Branding issue |
| For AI-assisted configuration: an evaluation loop that improves the configuration-writing instructions automatically, and a hierarchy of skills if one file gets too big. | Agreed, as an exploration. | AI configuration issue |
| For larger and more complex data, such as several molecule types in one coordinate system, look at Seq* and Mol* 6.0, including projecting annotations onto 3D structures. | Agreed, as an exploration, building on the MolSequenceSpec engagement ([log](../docs/program/mss-engagement.md)). | Seq*/Mol* 6.0 issue |
| Archive the production release with Zenodo and Software Heritage. | Agreed. 5.0.0 was released on 23 November 2026. We will archive it with Zenodo once the author list is agreed, and request a Software Heritage save. | Archiving issue |
| Follow up the potential adopters identified in Q3. | Agreed. We will name them in the ecosystem table once they adopt ProtVista and are happy to be named. | Private |

## What we are not changing, and why

- **We are keeping declarative configuration.** We asked whether a configuration-driven approach is still worth it, now that AI assistants can write code. The Board's view was that a declarative schema suits AI agents better than code: configurations are portable, can be referenced, and can be combined. We are keeping the published JSON Schema and the configuration-first design.
- **We will keep ProtVista discoverable to AI tools.** A Board member warned that, unless they are pointed to it, AI agents may build their own viewers instead of using ProtVista. We will keep `llms.txt` and the configuration instructions up to date, and include this in the AI configuration evaluation above.

## Next steps

The actions above are filed as GitHub issues and planned for Q4. The revised roadmap and sustainability plan (#387) will take this review into account.

---

This work was supported by the Research Software Maintenance Fund, managed by the Software Sustainability Institute and funded by UKRI grant reference AH/Z000114/1.
