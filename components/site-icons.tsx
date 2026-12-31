/**
 * The site's tab and home screen icons (#600): the GemsForge mark on a white
 * tile, so its dark lines stay visible on a dark browser tab. Every document
 * shell renders this in its head; `lib/image-manager.html` repeats the same links.
 * The files match Drive › Brand Kit › Favicon. `/favicon.ico` covers requests
 * from browsers that ignore the links.
 */
export function SiteIcons() {
  return (
    <>
      <link rel="icon" type="image/png" sizes="32x32" href="/assets/gemsforge-favicon-32.png" />
      <link rel="icon" type="image/png" sizes="192x192" href="/assets/gemsforge-favicon-192.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/assets/gemsforge-apple-touch-icon-180.png" />
    </>
  );
}
