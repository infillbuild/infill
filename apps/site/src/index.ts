// The public website, as a package of its own. apps/web mounts these on its routes for now (same server, same origin);
// the site shares only the design system (packages/ui) with the app, so it can become an app of its own later.
export { analyticsScript } from "./analytics";
export { SiteLayout } from "./Layout";
export { Landing } from "./Landing";
export { Privacy } from "./legal/Privacy";
export { Terms } from "./legal/Terms";
export { DocsPage } from "./docs/DocsPage";
export { DOCS_HOME, docMarkdown, findDoc, type Doc } from "./docs/pages";
export { docHead, isPageKey, llmsFullTxt, llmsTxt, OG_HEIGHT, OG_WIDTH, PAGES, pageHead, robotsTxt, sitemapXml, structuredData, type PageKey } from "./seo";
// Headlines and text wait on this one file, so it's worth asking for before the stylesheet does.
export { default as SITE_FONT } from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
