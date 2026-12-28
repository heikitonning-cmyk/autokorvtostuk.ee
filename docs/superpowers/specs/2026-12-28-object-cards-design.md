# Object cards and photo sharing
Follow-up to deployed #95. Heiki wants no duplicated amounts, tappable cards editing their own content, and selected photo sending to the customer.
- Keep homepage and work order untouched; one consolidated financial card, one amount heading; list price lines and costs below without duplicate subtotals. Show unknown costs honestly, distinguish signed sheet and issued invoice if different.
- Each editable card is a semantic full-card link opening just its own editor (work, pricing/costs, contact). Existing save, authorization, immutable signed sheet/invoice protections remain. Photos and other actions expand as appropriate; signed content is read-only.
- Photos: choose one or several, explicit verified recipient and final send; no automatic sending. Use existing company mail connection; manager-only, same-job photos, secure attached files and idempotent outcomes.
- Preserve current framework, no new paid service. A single full form forcing scrolling or duplicating price cards was rejected; section links reuse existing validated save flow without separate data stores.
