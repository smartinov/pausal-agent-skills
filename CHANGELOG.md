# Changelog

Verzije su CalVer `YYYY.M.N`. Svaka izmena propisa navodi ID-jeve redova koje dira.

## Neobjavljeno

- 2026.12.2: Invoice template: two-line sr/en column headers, bold due date and total, and a signature block at the foot of the page. The block appears when `agencija.json` has `odgovorno_lice` or `potpis` (PNG or JPEG in the workspace, embedded in the HTML). Existing workspaces keep their own `Sabloni/faktura.html`.
- 2026.12.1: An invoice with `mesto_prometa` prints the place-of-supply note itself, and only while `limit.pdv-inostranstvo` is verified for the supply date. A foreign-currency account in `agencija.json` takes an optional `adresa_banke` and `troskovi` (`SHA`, `OUR`, `BEN`), both shown in the payment line.
- 2026.12.0: The PDV limit leaves out services supplied abroad (new row `limit.pdv-inostranstvo`); the paušal limit still counts them. A draft with `"mesto_prometa":"inostranstvo"` writes the marker into the KPO note as its own item; `kpo.mjs inostranstvo` marks older service-only rows. Each row is excluded only if the rule is verified for its supply date.
- 2026.10.5: The invoice email template lives in the workspace `AGENTS.md` (section „Mejl uz fakturu") instead of the never-shipped `Sabloni/mail-faktura-*.txt`. Existing workspaces move their text there.
- 2026.10.4: Invoice with a currency clause (`placanje: "RSD"`): price in EUR, payment in RSD to the dinar account at the NBS middle rate. `init` also creates `Registracija/`.
- 2026.10.3: Add Claude directory listing metadata (display name, homepage, documentation, support, privacy, terms, repository, keywords) and a privacy section on the site.
- 2026.10.2: Detect Codex plugin folders by directory in `init` so the manifest icon is not traced as script-reachable by plugin validation.
- 2026.10.1: Use Claude's conventional icon path without the cross-tool manifest field; remove embedded certificate metadata from the shipped icons for the privacy check.
- 2026.10.0: Add the Paušal icon for Claude and Codex plugin listings and the project README.
- Kostur plugin-a `pausal` za Claude Code i Codex.
