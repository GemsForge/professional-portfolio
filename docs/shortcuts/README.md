# Apple Shortcuts

Owner-only conveniences for this Mac. They are not part of the site build.

## GemsForge Dashboard

`GemsForge Dashboard.shortcut` opens the **Dashboard · GemsForge Studio**
Safari web app (start URL `https://www.gemsforge.com/admin/dashboard`).

- Import: double-click the `.shortcut` file and choose **Add Shortcut**.
- The shortcut targets the web app by its bundle ID
  `com.apple.Safari.WebApp.D5E35F0A-2B87-49E3-8A7B-92CD15E8198E`. That ID is
  unique to the web app saved on this Mac, so on another Mac (or after
  re-saving the web app from Safari) the shortcut will not find it.
- To rebuild after re-saving the web app, update the bundle ID in
  `gemsforge-dashboard.source.plist`, then:

  ```bash
  plutil -convert binary1 -o "$TMPDIR/dash.shortcut" docs/shortcuts/gemsforge-dashboard.source.plist
  shortcuts sign --mode anyone --input "$TMPDIR/dash.shortcut" --output "docs/shortcuts/GemsForge Dashboard.shortcut"
  ```
