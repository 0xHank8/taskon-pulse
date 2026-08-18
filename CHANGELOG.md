# Changelog

All notable changes to Taskon Pulse are documented in this file.

## [0.1.2] - 2026-08-18

### Fixed

- Display the complete Taskon campaign title after trimming surrounding whitespace.
- Use `Taskon #<id>` only when the source title is empty.
- Remove the greedy `Social Boost:.*-` prefix stripping that truncated titles containing multiple hyphens or numeric suffixes.
- Use the same campaign-title formatter in the campaign list, detail header, screenshot queue, archive list, policy selector, and monitor preview.

### Compatibility

- No database migration or public API change is required.
- Existing stored Taskon titles are not rewritten.

## [0.1.1] - 2026-08-18

### Added

- Configure an independent hard target for each parsed social task when creating a monitor.
- Edit a social task target while its campaign is active or paused, with validation and a `target_updated` audit record.
- Track whether a social task target has been configured and keep newly synchronized tasks pending until an operator sets one.
- Return multiple social series from the dashboard timeline and show all active series by default.
- Focus an individual task to display its forecast, forecast interval, hard target, and operating target.

### Changed

- Recalculate operating targets per platform without overwriting saved hard targets.
- Exclude unconfigured social tasks from forecasts, risk, and delivery summaries while continuing data and evidence collection.
- Derive campaign participation reference targets from the highest configured required social-task targets.

## [0.1.0] - 2026-07-29

- Initial public release of Taskon Pulse.
