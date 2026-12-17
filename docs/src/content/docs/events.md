---
title: Events
---

The viewer and its parts dispatch `CustomEvent`s the host can listen to —
to wire the viewer into your own UI, refresh surrounding state, or surface
failures. Every event on this page bubbles, so a listener on the element
itself or on one of its ancestors works. The three `protvista-*` events and
`change` are not composed, though, so they stop at a containing shadow root (see
[Inside a shadow root](#inside-a-shadow-root)).

## Every event

| Event | Emitted by | When it fires | `detail` | Bubbles | Composed |
| --- | --- | --- | --- | --- | --- |
| `protvista-event` | `<protvista-uniprot>` | Each time `hasData` goes from `false` to `true`: after the first load that has data, and again only when data arrives after a load that had none (from a new load or a retry). It does not fire on every load: switching to a second accession that also has data does not fire it again. | `{ hasData: true }` | Yes | No |
| `protvista-layout-change` | `<protvista-uniprot>` | The row/track arrangement changes, whether from the API or a UI control — a reorder, or showing or hiding a row or track. Once per real change, never for a no-op. | `LayoutPatch`: `{ order: string[] \| null, tracks: Record<string, string[]>, hidden: { rows: Record<string, boolean>, tracks: Record<string, Record<string, boolean>> } }` — `order` is the user's row order (`null` = authored order), `tracks` maps each row id to that row's track ids in order (a row absent keeps its authored track order), and `hidden` holds the show/hide choices that differ from the config (`true` = hidden, `false` = shown): `rows` by row id, `tracks` by row id and then track id. The patch is the whole difference from the authored layout, so hiding a row with nothing reordered arrives as `order: null` and `tracks: {}`: save `hidden` too, or those choices are lost. | Yes | No |
| `protvista-error` | `<protvista-uniprot>` | Any routed problem or warning: config validation, sequence or track fetch failures, data transforms, tooltip-field misses — the same reports the console and the error panel show. | `{ phase, severity, message, source?, issues, context }` — `phase` is one of `config`, `sequence`, `track-fetch`, `set-track-data`, `track-data`, `transform-calculate`, `tooltip-field-miss`, `image-export`; `severity` is `'error' \| 'warning' \| 'info'`; `message` is the human-readable line (console tag stripped); `source` is the URL or path when there is one; `issues` is a [`ValidationIssue[]`](/protvista/troubleshooting) (`path`, `message`, `code`, optional `severity`): the config's issues for `config`, the warning itself for `track-data` and `tooltip-field-miss`, and empty for the other phases; `context` carries whatever is relevant to the phase (`accession`, `groupId`, `trackId`, `url`, `status`, …). Every string in `detail` is plain text, and `message` and each `issues[].message` can quote the config or a data file (a colour value from a feature file, for instance), so insert them with `textContent`, never `innerHTML`. See [Troubleshoot errors](/protvista/troubleshooting). | Yes | No |
| `structures-loaded` | `<protvista-uniprot-structure>` | The structure sources (PDBe, AlphaFold, 3D-Beacons) have been fetched and processed for the current accession — once per connection that has an `accession` or `checksum`. | `ReadonlyArray<ProcessedStructureData>` — rows with `id`, `source`, `method?`, `resolution?`, `chain?`, `positions?`, `downloadUrl?`, `sourceDBLink?`, `protvistaFeatureId`, `amAnnotationsUrl?`, `isoformId?`, `isoformIsCanonical?`, `oligomericState?`. | Yes | Yes |
| `structure-viewer-error` | `<protvista-uniprot-structure>` | The 3D viewer (Mol*), which downloads when the panel is put on the page, could not be loaded. The panel shows a message in its place, and the structure table still works. | `{ error }` — whatever the import was rejected with, usually an `Error`. | Yes | Yes |
| `row-click` | `<protvista-uniprot-datatable>` (the structure table inside `<protvista-uniprot-structure>`) | A table row is activated — a click on it, or selecting the focused row from the keyboard. | The row record itself — `ProcessedStructureData` for the structure table. | Yes | Yes |
| `change` | `<protvista-uniprot>` and its tracks | The viewer sends one when the highlight is cleared: by a click on empty space in a track, by Escape, or by `clearHighlight()`. Only if something was highlighted. It also sends one when a zoom or pan button is pressed, and when a new `accession` replaces the protein on screen. The tracks send one for a click or hover on a feature, and for a zoom or pan. See [The `change` event](#the-change-event). | `{ eventType: 'reset', highlight: null }` for a cleared highlight; `display-start` and `display-end` for a range; a track's own carry `eventType`, `feature`, `coords`, `highlight` and `track`, or `display-start` and `display-end`. | Yes | No |

`composed: Yes` means the event crosses shadow DOM boundaries, so a listener
outside the component's shadow root still sees it.

### Inside a shadow root

The three `protvista-*` events and `change` are not composed, so they stop at the
shadow root that contains the viewer. If you render `<protvista-uniprot>` inside your
own component's shadow root, a listener on `document` never sees them: listen
on the viewer itself, or on an element inside that shadow root.

## Listening

```js
const viewer = document.querySelector('protvista-uniprot');

viewer.addEventListener('protvista-event', (e) => {
  if (e.detail.hasData) console.log('viewer has data');
});

viewer.addEventListener('protvista-error', (e) => {
  const { phase, severity, message, issues } = e.detail;
  // message and each issues[].message are plain text that may quote the
  // config or a data file: show them with textContent, never innerHTML.
  reportToUi({ phase, severity, message, issues });
});

// Bubbles up from the structure table:
viewer.addEventListener('row-click', (e) => {
  console.log('selected structure', e.detail.id);
});
```

In React the same listeners attach with a `ref` — see
[React host integration](/protvista/react-integration).

## The `change` event

Most `change` events come from the Nightingale tracks and bubble through the
viewer: a click or hover on a feature, a zoom, a pan. Their payload is
described in [React host integration](/protvista/react-integration).

The viewer also sends its own, in two cases.

**The range on screen changes** because a
[zoom or pan button](/protvista/embed#zoom-and-pan) was pressed, or because a
new `accession` has replaced the protein on screen and is shown whole. The event
has only `display-start` and `display-end`, like the one a drag sends, so the
same listener follows both:

```js
viewer.addEventListener('change', (e) => {
  const { 'display-start': start, 'display-end': end } = e.detail ?? {};
  if (start && end) console.log(`residues ${start} to ${end}`);
});
```

**The highlight is cleared.** A click on a feature highlights its range on every
track and on the 3D structure, and that highlight goes away when the user clicks
empty space in a track or presses Escape, or when your page calls
`clearHighlight()`:

```js
viewer.addEventListener('change', (e) => {
  if (e.detail?.eventType === 'reset') console.log('highlight cleared');
});

myClearButton.addEventListener('click', () => viewer.clearHighlight());
```

- `highlight` is `null` on that event, and there is no `feature`, `coords` or
  `track`.
- Nothing is sent when nothing was highlighted.
- Form controls inside the viewer, such as the variant filters, send the
  browser's own `change` events, which have no `detail`. Hence the `?.` above.
- Clearing the highlight also closes the click tooltip, so one press of Escape
  does both. While an ⓘ note is open, Escape closes the note and the highlight
  stays until the next press.
- Escape clears the highlight in every viewer on the page. An Escape your page
  has already handled, with `preventDefault()`, is ignored.
