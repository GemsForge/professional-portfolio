# Applying the Brand kit

Open Studio → Settings → Studio preferences → Brand kit. Save a kit first in
Studio → Brand kit. Each switch is off initially. Save the settings to apply
the selected surfaces. Reload Studio after changing its theme. The catalog
theme picker becomes available again when the Studio switch is off.

Choose the kit color names for each light and dark role. Dark colors must be
chosen explicitly. Email uses its own header, canvas, text, accent and
on-dark roles. Settings checks the text and background pairs at 4.5:1 and
names the first failing pair. The site font switch uses the kit's heading and
body fonts. Only upload fonts whose licenses permit public embedding.

The Worker adds validated styles to the page head. It caches rendered CSS by
the settings and kit object revisions. Static source files remain unchanged.
The public font route serves only the currently applied heading and body files.
Templates uses the same palette for its preview, formatted copy and HTML
download. Turning a switch off restores its built-in appearance.

A missing or unreadable kit, missing or ambiguous color name, failed contrast
check or storage failure causes the affected surface to use its built-in
appearance. Settings reports the reason. Brand kit editing warns when a save
would break an applied surface. Correct the mapping or restore a valid kit
before applying it again.

Hard-coded colors in gradients, shadows and some dark bands remain in
`site.css`. Review each public page type after changing the palette and track
any remaining mismatches separately. Visitor appearance preferences remain
independent. Drive, mail signatures and other applications are unchanged.

Settings saves carry the revision loaded by the editor. A stale tab receives a
conflict and must reload before saving again. Public Brand kit colors take
precedence over a previously selected visitor palette while enabled.
