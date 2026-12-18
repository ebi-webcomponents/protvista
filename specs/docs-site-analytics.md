# Page-view analytics for the docs site and playground

**Status: parked (10 November 2026).** Waiting on two decisions: which tool, and what EMBL-EBI's data protection officer (DPO) requires. Nothing has been built.

## Why

The roadmap's KPIs (`ROADMAP.md`, "Measuring Success") include:

> "Playground and documentation site page views."

> "Webinar views and feedback survey results."

They are to be reported "to the Advisory Board and SSI". Neither can be reported today:

- The docs site (`https://ebi-webcomponents.github.io/protvista/`, Astro + Starlight, built by `test-and-deploy.yml` into `site/` and served by GitHub Pages) has no analytics. GitHub Pages does not count visitors, and the repository's traffic API covers the repository, not the Pages site.
- The only webinar figure is GitHub's download count for `protvista-v5-webinar.mp4` on the `v5.0.0-beta.2` release: 39 on 10 November 2026. It's a rough proxy, because one viewing can make several requests and bots count too.

The docs, the playground (`/protvista/playground/`) and the webinar page (`/protvista/webinar/`) are one site, so one tag covers all three.

**Counting starts the day the tag goes live; there is no backfill.** The grant ends on 31 January 2027, so the sooner this lands the more Q4 data there is.

## Constraints

- **The OMP**, section 3.2: "We will minimise collection of personal data." Personal data is handled under EMBL-EBI Internal Policy 68 on General Data Protection, not UK or EU law directly. So the DPO decides what needs consent.
- **No budget:** the grant has £0 for "Directly incurred – Other", so a paid tool needs money from elsewhere.
- **Reporting:** report page views, not users or visitors. In Q1, GA4's active-users figure for UniProt was bot-contaminated (see the Q1 report notes).

## Options

| Option | Cost | Cookies | Consent | Notes |
|---|---|---|---|---|
| **GoatCounter** (recommended) | Free for non-commercial use | None | Generally not needed | Open source; one script tag; page views per page; custom events. Repeat visits are detected from a short-lived hash, not a stored ID. |
| **Cloudflare Web Analytics** | Free | None | Generally not needed | One script tag; needs a Cloudflare account; page loads only, no custom events. |
| **Plausible** | Paid | None | Generally not needed | EU-hosted; outside the grant budget. |
| **Umami** | Free if self-hosted | None | Generally not needed | Needs somewhere to host it. |
| **New GA4 property, minimal settings** | Free | Yes (`_ga`) | Needed, or the DPO's agreement | Matches UniProt's GA4 tooling. See below. |

"Generally not needed" means the tool stores and reads nothing on the visitor's device and builds no profile. The DPO still has to confirm it, and the site still needs a short privacy note.

### If GA4 is chosen

Minimal settings in the new property's Admin:

- Google signals off; no Google Ads link; ads personalisation off.
- Granular location and device data off (country only).
- Data retention 2 months. This only affects Explorations; standard reports keep their totals.
- User-ID and user-provided data collection off.
- Enhanced measurement: page views only.

In the tag: `allow_google_signals: false` and `allow_ad_personalization_signals: false`.

Consent is what decides whether GA4 gives any numbers:

- **Consent Mode, defaulting to "denied", no banner:** GA4 receives cookieless pings and uses them only for modelling. A site this size is below the traffic minimum for modelling, so reports would be close to empty. Whether those pings need consent anyway is contested.
- **Consent Mode with an opt-in banner:** counts only visitors who accept, so it's an undercount, but an honest one. EBI's own sites show a data-protection banner, which might be reusable here.
- **Tag without consent:** only if the DPO agrees.

## Decisions needed

1. **Tool:** GoatCounter, or another cookieless tool, or GA4.
2. **The DPO's view:** is a privacy note enough for a cookieless tool? For GA4, is consent required?
3. **For GA4 only:** can EBI's data-protection banner be used outside `ebi.ac.uk`, or do we build a small one?

## Implementation (once decided)

1. Create the account or property. GoatCounter: a site code such as `protvista`. GA4: a web stream for `ebi-webcomponents.github.io/protvista`, with the settings above.
2. Add the tag to every page through Starlight's `head` option in `docs/astro.config.mjs`. The playground is an Astro page under the same layout, so check that it gets the tag too.
3. Add a short privacy page to the docs: what is counted, by which tool, what is not collected, and a contact. Link it from the footer next to the funding acknowledgement.
4. Optional custom events in the playground: preset loaded, config copied, config downloaded, and local file loaded. Use counts only, never the config's contents or file names.
5. Tag only the deployed site. Skip local `docs:dev` runs and the docs build that every PR's **Build** check runs, for example by adding the tag only when `site` is the production URL or an environment variable is set in `test-and-deploy.yml`.
6. Tests: a built-site check that every page has the tag exactly once (like `src/__spec__/funding-acknowledgement.spec.ts`), and that the privacy page exists and is linked.

## Done when

- Page views for the docs, the playground and the webinar page can be read per month.
- The privacy page is live and the DPO has agreed the setup.
- The KPI line in the Q4 Advisory Board and SSI reports uses these figures, with their caveats.

## Related

- Webinar feedback survey: not started. It could be a short form linked from the webinar page; it's a separate task.
