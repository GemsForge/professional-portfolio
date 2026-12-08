"use client";

// Intentional: use browser navigation because client-side route transitions are failing.
/* eslint-disable @next/next/no-html-link-for-pages */
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  siDotnet,
  siGithub,
  siPostgresql,
  siReact,
  siRedux,
  siSqlite,
  siTypescript,
} from "simple-icons";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import type { KnowledgeResource } from "@/lib/knowledge-types";

type LibraryFolder = {
  path: string;
  label: string;
  group: "handbooks" | "governance" | "delivery" | "assets";
  description: string;
};

/** Names the four separately addressable areas of the owner library. */
export type KnowledgeModule =
  | "handbooks"
  | "governance"
  | "delivery"
  | "assets";

/** Handbook filter ids; each equals the folder segment after `handbooks/`. */
const handbookCategoryIds = [
  "architecture",
  "backend",
  "data",
  "project-management",
  "codex",
  "git",
  "quality",
] as const;

type HandbookCategory = (typeof handbookCategoryIds)[number];

/** Narrows a `handbooks/<segment>` folder segment to a known filter id. */
function isHandbookCategory(value: string): value is HandbookCategory {
  return (handbookCategoryIds as readonly string[]).includes(value);
}

/** One published Markdown handbook card; unknown folders show only under All. */
type Handbook = {
  resourceId: string;
  title: string;
  category?: HandbookCategory;
  categoryLabel: string;
  description: string;
  tags: string[];
  searchText: string;
};

/** Uses saved library logos first, then bundled Simple Icons when available. */
function HandbookTechnologyIcon({ tag }: { tag: string }) {
  const savedLogos: Record<string, string> = {
    OpenAPI: "/assets/auralogbook-stack/swagger.png",
    React: "/assets/auralogbook-stack/react.png",
    Redux: "/assets/auralogbook-stack/redux.png",
    SQLite: "/assets/auralogbook-stack/sqlite.png",
    TypeScript: "/assets/auralogbook-stack/typescript.png",
  };
  if (savedLogos[tag])
    return (
      <img
        alt=""
        aria-hidden="true"
        className="dependency-chip-logo"
        src={savedLogos[tag]}
      />
    );
  const icons = {
    "ASP.NET Core": siDotnet,
    GitHub: siGithub,
    PostgreSQL: siPostgresql,
    React: siReact,
    Redux: siRedux,
    SQLite: siSqlite,
    TypeScript: siTypescript,
  };
  const icon = tag in icons ? icons[tag as keyof typeof icons] : undefined;
  return icon ? (
    <svg
      aria-hidden="true"
      className="dependency-chip-logo"
      focusable="false"
      role="img"
      viewBox="0 0 24 24">
      <path d={icon.path} />
    </svg>
  ) : null;
}

const folders: LibraryFolder[] = [
  {
    path: "handbooks/architecture",
    label: "Architecture",
    group: "handbooks",
    description: "System structure and feature-oriented application design.",
  },
  {
    path: "handbooks/backend",
    label: "Backend",
    group: "handbooks",
    description: "API, service, and microservice engineering.",
  },
  {
    path: "handbooks/data",
    label: "Data",
    group: "handbooks",
    description: "Database engineering, schemas, and testing.",
  },
  {
    path: "handbooks/codex",
    label: "Codex",
    group: "handbooks",
    description: "Development workflows and Codex reference guides.",
  },
  {
    path: "handbooks/project-management",
    label: "Project management",
    group: "handbooks",
    description: "GitHub Projects and project delivery practices.",
  },
  {
    path: "handbooks/git",
    label: "Git and GitHub",
    group: "handbooks",
    description: "Git and GitHub workflows and best practices.",
  },
  {
    path: "handbooks/quality",
    label: "Quality",
    group: "handbooks",
    description: "Testing, QA, and verification.",
  },
  {
    path: "governance",
    label: "Governance and standards",
    group: "governance",
    description:
      "Coding, accessibility, operating, and source-of-truth guidance.",
  },
  {
    path: "governance/templates/ci",
    label: "CI templates",
    group: "governance",
    description: "Reusable workflow templates and repository policy examples.",
  },
  {
    path: "governance/templates/development",
    label: "Development templates",
    group: "governance",
    description: "Checkpoint and sprint delivery templates.",
  },
  {
    path: "delivery",
    label: "Delivery references",
    group: "delivery",
    description:
      "Definition of Done, development checkpoints, and sprint reports.",
  },
  {
    path: "assets/logos",
    label: "Tool and brand logos",
    group: "assets",
    description: "Technology marks used in developer reference materials.",
  },
];

const sections = [
  {
    id: "handbooks",
    title: "Handbooks",
    description: "Long-form guides grouped by the work they support.",
  },
  {
    id: "governance",
    title: "Governance",
    description: "Shared standards, policies, and reusable ways of working.",
  },
  {
    id: "delivery",
    title: "Delivery",
    description:
      "Definition of Done, development checkpoints, and sprint delivery resources.",
  },
  {
    id: "assets",
    title: "Assets",
    description:
      "Tool and brand logos used throughout the developer reference library.",
  },
] satisfies { id: KnowledgeModule; title: string; description: string }[];

const handbookCategories: { id: HandbookCategory | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "architecture", label: "Architecture" },
  { id: "backend", label: "Backend" },
  { id: "data", label: "Data" },
  { id: "project-management", label: "Project management" },
  { id: "codex", label: "Codex" },
  { id: "git", label: "Git and GitHub" },
  { id: "quality", label: "Quality" },
];

const shelfReferences: {
  id: "governance" | "delivery";
  title: string;
  description: string;
  items: { title: string; resourceTitle: string }[];
}[] = [
  {
    id: "governance",
    title: "Governance shelf",
    description: "Shared standards and reusable ways of working.",
    items: [
      {
        title: "Technology and coding standards",
        resourceTitle: "Technology and coding standards",
      },
      {
        title: "GemsForge coding preferences",
        resourceTitle: "GemsForge coding preferences",
      },
      {
        title: "Knowledge base source of truth",
        resourceTitle: "Knowledge base source of truth",
      },
      {
        title: "Accessibility and responsive standards",
        resourceTitle: "Accessibility and responsive standards",
      },
      {
        title: "React and Redux best practices",
        resourceTitle: "React and Redux best practices",
      },
      {
        title: "GitHub Actions standard",
        resourceTitle: "GitHub Actions standard",
      },
      {
        title: "Portable GitHub development policy kit",
        resourceTitle: "Portable GitHub development policy kit",
      },
      { title: "Knowledge base TODO", resourceTitle: "Knowledge base TODO" },
    ],
  },
  {
    id: "delivery",
    title: "Delivery references",
    description: "Checklists and templates for delivering work consistently.",
    items: [
      { title: "Definition of Done", resourceTitle: "Definition of Done" },
      {
        title: "Development checkpoint template",
        resourceTitle: "Development checkpoint template",
      },
      {
        title: "Sprint delivery report template",
        resourceTitle: "Sprint delivery report template",
      },
      {
        title: "GemsForge Development Operating Standard",
        resourceTitle: "GemsForge Development Operating Standard",
      },
    ],
  },
];

/** Sends public and owner readers to their matching shells; private document APIs still require the owner identity. */
function readerHref(resourceId: string, publicMode = false) {
  return publicMode
    ? `/knowledge/${encodeURIComponent(resourceId)}`
    : `/admin/knowledge/read?id=${encodeURIComponent(resourceId)}`;
}

/** Formats the stored creation time for the owner's reference tools. */
function formatCreatedAt(createdAt: string) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

/**
 * Renders the existing directory view for public read-only browsing and owner
 * management and backup export. Native anchors preserve route behavior; owner
 * routes and APIs enforce authorization independently of this presentation mode.
 *
 * Owner views (not `publicMode`, not `uploaderOnly`) render inside the
 * GemsForge Studio frame (#235): the calling page wraps them in
 * `<StudioShell activeId="dev-wiki">`, which supplies the `main` landmark, and
 * this component lays the catalog out as panels (browse rail, handbooks,
 * shelves) or a module page as folders beside a module switcher, with the
 * library tools portalled into the studio top bar. Public views keep the site
 * header, hero and footer.
 */
export function KnowledgeDirectory({
  initialModule,
  initialFolder,
  publicMode = false,
  uploaderOnly = false,
}: {
  /** Selects a dedicated module page; omit it to render the module index. */
  initialModule?: KnowledgeModule;
  /** Optionally narrows a module page to one of its folders. */
  initialFolder?: string;
  /** Loads public-safe metadata and omits every owner mutation or download action. */
  publicMode?: boolean;
  /** Renders the owner-gated Wiki uploader and saved-reference table in Manage Project Assets. */
  uploaderOnly?: boolean;
}) {
  const [resources, setResources] = useState<KnowledgeResource[]>([]);
  const [activeFolder] = useState<string | null>(
    folders.some(
      (folder) =>
        folder.path === initialFolder &&
        (!initialModule || folder.group === initialModule),
    )
      ? initialFolder!
      : null,
  );
  const [search, setSearch] = useState("");
  const [handbookSearch, setHandbookSearch] = useState("");
  const [activeHandbookCategory, setActiveHandbookCategory] = useState<
    HandbookCategory | "all"
  >("all");
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // The studio top bar's actions slot (owner views); null until hydrated, so the tools render in place until then.
  const actionsSlot = useStudioActionsSlot();

  const loadResources = useCallback(async () => {
    const response = await fetch(
      publicMode ? "/api/public/knowledge" : "/api/knowledge",
      {
        headers: { Accept: "application/json" },
        cache: "no-store",
      },
    );
    if (!response.ok)
      throw new Error(
        publicMode
          ? "Could not load the Developer Wiki. Refresh the page and try again."
          : "Could not load your references. Refresh the page and try again.",
      );
    const data = (await response.json()) as { resources?: KnowledgeResource[] };
    setResources(Array.isArray(data.resources) ? data.resources : []);
  }, [publicMode]);

  // Keep the parent Manage Project Assets step sized to the embedded uploader content.
  useEffect(() => {
    if (!uploaderOnly || window.parent === window) return;

    const reportHeight = () => {
      window.parent.postMessage(
        {
          type: "knowledge-uploader-resize",
          height: Math.ceil(document.documentElement.scrollHeight),
        },
        window.location.origin,
      );
    };
    const observer = new ResizeObserver(reportHeight);
    observer.observe(document.documentElement);
    window.addEventListener("load", reportHeight);
    reportHeight();

    return () => {
      observer.disconnect();
      window.removeEventListener("load", reportHeight);
    };
  }, [uploaderOnly]);

  useEffect(() => {
    async function fetchResources() {
      try {
        await loadResources();
      } catch (error) {
        setIsError(true);
        setMessage(
          error instanceof Error
            ? error.message
            : "Could not load your references.",
        );
      } finally {
        setIsLoading(false);
      }
    }
    void fetchResources();
  }, [loadResources]);

  const selectedFolder = folders.find((folder) => folder.path === activeFolder);
  const activeModule = sections.find((section) => section.id === initialModule);
  const moduleFolders = folders.filter(
    (folder, index) =>
      (!initialModule || folder.group === initialModule) &&
      folders.findIndex((candidate) => candidate.path === folder.path) ===
        index,
  );
  const moduleResources = initialModule
    ? resources.filter((resource) =>
        folders.some(
          (folder) =>
            folder.group === initialModule && folder.path === resource.folder,
        ),
      )
    : [];
  const folderResources = selectedFolder
    ? resources.filter((resource) => resource.folder === selectedFolder.path)
    : initialModule
      ? moduleResources
      : resources;
  const visibleResources = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return folderResources.filter((resource) =>
      [resource.title, resource.folder, resource.filename].some((value) =>
        value.toLocaleLowerCase().includes(query),
      ),
    );
  }, [folderResources, search]);
  /** Applies the landing-page category and text filters without altering the source list. */
  const libraryHandbooks = useMemo(() => {
    return resources
      .filter(
        (resource) =>
          resource.contentType === "text/markdown" &&
          resource.folder.startsWith("handbooks/"),
      )
      .map((resource): Handbook => {
        const segment = resource.folder.split("/")[1] ?? "";
        const category = isHandbookCategory(segment) ? segment : undefined;
        const categoryLabel =
          handbookCategories.find((entry) => entry.id === category)?.label ??
          "Handbook";
        return {
          resourceId: resource.id,
          title: resource.title,
          category,
          categoryLabel,
          description:
            resource.description ??
            (publicMode
              ? "Published Markdown handbook in the Developer Wiki."
              : "Private Markdown handbook added to the developer library."),
          tags: resource.tags ?? [],
          searchText:
            resource.searchText ??
            `${resource.title} ${resource.filename} ${resource.folder}`,
        };
      });
  }, [publicMode, resources]);
  const visibleHandbooks = useMemo(() => {
    const query = handbookSearch.trim().toLocaleLowerCase();
    return libraryHandbooks.filter(
      (handbook) =>
        (activeHandbookCategory === "all" ||
          handbook.category === activeHandbookCategory) &&
        (!query ||
          `${handbook.title} ${handbook.description} ${handbook.searchText} ${handbook.tags.join(" ")}`
            .toLocaleLowerCase()
            .includes(query)),
    );
  }, [activeHandbookCategory, handbookSearch, libraryHandbooks]);

  async function addReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setIsSubmitting(true);
    setIsError(false);
    setMessage("Adding reference…");
    try {
      const response = await fetch("/api/knowledge", {
        method: "POST",
        body: new FormData(form),
        cache: "no-store",
      });
      const data = (await response.json()) as {
        error?: string;
        resource?: KnowledgeResource;
      };
      if (!response.ok)
        throw new Error(data.error || "Could not save this reference.");
      form.reset();
      // Markdown opens in the reader right away, so only refresh the list when staying here.
      if (data.resource?.contentType === "text/markdown") {
        const target =
          uploaderOnly && window.parent !== window ? window.parent : window;
        target.location.assign(readerHref(data.resource.id, true));
        return;
      }
      await loadResources();
      setMessage("Reference added to your library.");
    } catch (error) {
      setIsError(true);
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save this reference.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (uploaderOnly) {
    return (
      <main id="main" className="wrap knowledge-page knowledge-uploader-embed">
        <section
          id="manage-references"
          className="library-management"
          aria-label="Add a document to the Developer Wiki">
          <form className="knowledge-form" onSubmit={addReference}>
            <label htmlFor="knowledge-title">Title</label>
            <input
              id="knowledge-title"
              name="title"
              type="text"
              maxLength={160}
              required
              autoComplete="off"
            />
            <label htmlFor="knowledge-folder">Library folder</label>
            <select
              id="knowledge-folder"
              name="folder"
              required
              defaultValue={selectedFolder?.path ?? ""}>
              <option value="" disabled>
                Select a folder
              </option>
              {moduleFolders.map((folder) => (
                <option value={folder.path} key={folder.path}>
                  {folder.label}
                </option>
              ))}
            </select>
            <label htmlFor="knowledge-file">Reference file</label>
            <input
              id="knowledge-file"
              name="file"
              type="file"
              accept=".pdf,.docx,.md,.markdown,.txt,.html,.htm,.png,.jpg,.jpeg,.webp,.tif,.tiff,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain,text/html,image/png,image/jpeg,image/webp,image/tiff"
              required
            />
            <button className="button" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Adding…" : "Add to directory"}
            </button>
          </form>
          <p
            className="knowledge-message"
            role={isError ? "alert" : "status"}
            aria-live="polite">
            {message}
          </p>
        </section>
        <section
          className="library-section uploader-reference-list"
          aria-labelledby="uploader-references-heading">
          <div className="directory-toolbar">
            <div>
              <h2 id="uploader-references-heading">Saved references</h2>
              <p aria-live="polite">
                {isLoading
                  ? "Loading references…"
                  : `Showing ${visibleResources.length} of ${folderResources.length} references.`}
              </p>
            </div>
            <div className="directory-search">
              <label htmlFor="knowledge-uploader-search">
                Filter references
              </label>
              <input
                id="knowledge-uploader-search"
                type="search"
                autoComplete="off"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </div>
          {!isLoading && !visibleResources.length && !isError && (
            <p className="note" role="status">
              No saved references yet. Add one using the uploader above.
            </p>
          )}
          {visibleResources.length > 0 && (
            <div
              className="knowledge-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Saved reference documents table">
              <table className="knowledge-resource-table">
                <caption className="sr-only">
                  Saved knowledge references
                </caption>
                <thead>
                  <tr>
                    <th scope="col">File name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Area</th>
                    <th scope="col">Date created</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleResources.map((resource) => {
                    const folder = folders.find(
                      (entry) => entry.path === resource.folder,
                    );
                    return (
                      <tr key={resource.id}>
                        <th scope="row">
                          <span>{resource.filename}</span>
                          <small>{resource.title}</small>
                        </th>
                        <td>
                          {resource.contentType
                            .replace("text/", "")
                            .replace("application/", "")}
                        </td>
                        <td>{folder?.label || resource.folder}</td>
                        <td>
                          <time dateTime={resource.createdAt}>
                            {formatCreatedAt(resource.createdAt)}
                          </time>
                        </td>
                        <td className="knowledge-table-actions">
                          {(resource.contentType === "text/html" ||
                            resource.contentType === "text/markdown") && (
                            <a
                              href={readerHref(resource.id, true)}
                              target="_top">
                              View
                            </a>
                          )}
                          <a
                            href={`/api/knowledge/${encodeURIComponent(resource.id)}`}>
                            Download
                          </a>
                          <button
                            className="link-button"
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void deleteReference(resource)}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    );
  }

  /** Removes one owner-selected reference from the private library and refreshes its listing. */
  async function deleteReference(resource: KnowledgeResource) {
    setIsSubmitting(true);
    setIsError(false);
    setMessage(`Removing ${resource.filename}…`);
    try {
      const response = await fetch(
        `/api/knowledge/${encodeURIComponent(resource.id)}`,
        {
          method: "DELETE",
          cache: "no-store",
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(data.error || "Could not remove this reference.");
      await loadResources();
      setMessage(`${resource.filename} removed from your library.`);
    } catch (error) {
      setIsError(true);
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not remove this reference.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const title = activeModule ? activeModule.title : "Developer Wiki";
  const lead = activeModule
    ? activeModule.description
    : "An evolving reference of my notes, examples, and hard-won fixes for building software. I keep the details I’ve had to dig out of documentation, Stack Overflow, or conversations with other developers, so I can find and use them again.";

  // Catalog pieces, arranged below as the public page or the owner's studio panels.
  const rail = (
    <aside className="wiki-rail" aria-label="Browse the wiki">
      <p className="wiki-rail-label" id="wiki-rail-handbooks">
        Handbooks
      </p>
      <div
        className="handbook-filters"
        role="group"
        aria-label="Handbook category filters">
        {handbookCategories.map((category) => (
          <button
            aria-pressed={activeHandbookCategory === category.id}
            aria-controls="handbook-grid"
            className={
              activeHandbookCategory === category.id
                ? "handbook-filter is-active"
                : "handbook-filter"
            }
            key={category.id}
            onClick={() => setActiveHandbookCategory(category.id)}
            type="button">
            <span>{category.label}</span>
            <span className="wiki-count">
              {category.id === "all"
                ? libraryHandbooks.length
                : libraryHandbooks.filter(
                    (handbook) => handbook.category === category.id,
                  ).length}
            </span>
          </button>
        ))}
      </div>
      <p className="wiki-rail-label">Shelves</p>
      <nav className="wiki-rail-links" aria-label="Reference shelves">
        <a href="#governance">Governance</a>
        <a href="#delivery">Delivery</a>
      </nav>
      <p className="wiki-rail-tip">
        <strong>Reading path</strong>
        Start with Console architecture for UI boundaries, then Backend
        API for service boundaries, then Database Engineering for
        persistence decisions.
      </p>
    </aside>
  );
  const handbookSection = (
    <section
      className="library-section"
      id="handbooks"
      aria-labelledby="handbooks-heading">
      <div className="wiki-catalog-head">
        <h2 id="handbooks-heading">Handbooks</h2>
        <span className="wiki-result-count" aria-live="polite">
          {visibleHandbooks.length} of {libraryHandbooks.length}
        </span>
      </div>
      <label className="handbook-search">
        <span className="sr-only">Search handbooks</span>
        <input
          type="search"
          placeholder="Search by topic or technology"
          value={handbookSearch}
          onChange={(event) => setHandbookSearch(event.target.value)}
        />
      </label>
      <div className="handbook-grid" id="handbook-grid">
        {visibleHandbooks.map((handbook) => {
          const cardHref = readerHref(handbook.resourceId, publicMode);
          const cardContent = (
            <>
              <h3>{handbook.title}</h3>
              <div className="handbook-kicker">
                {handbook.categoryLabel}
              </div>
              <p>{handbook.description}</p>
              <ul
                className="dependency-chip-list handbook-tags"
                aria-label={`${handbook.title} technologies`}>
                {handbook.tags.map((tag) => (
                  <li key={tag}>
                    <span className="dependency-chip">
                      <HandbookTechnologyIcon tag={tag} />
                      <span className="dependency-chip-label">
                        {tag}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          );
          // Plain anchors preserve browser navigation, context menus, and assistive-technology discovery.
          return (
            <a
              className="handbook-card handbook-card-link"
              href={cardHref}
              key={handbook.resourceId}>
              {cardContent}
            </a>
          );
        })}
      </div>
      {!isLoading && visibleHandbooks.length === 0 && (
        <p className="handbook-empty" role="status">
          {libraryHandbooks.length === 0
            ? "No handbooks are published yet."
            : "No handbook matches that search. Try a broader term or choose All."}
        </p>
      )}
      {isLoading && (
        <p className="handbook-status" aria-live="polite">
          Loading handbook references…
        </p>
      )}
      {isError && (
        <p className="note" role="alert">
          {message}
        </p>
      )}
    </section>
  );
  const shelfSection = (
    <section
      className="library-shelves"
      aria-label="Governance and delivery references">
      {shelfReferences.map((shelf) => (
        <div className="library-panel" id={shelf.id} key={shelf.id}>
          <h2>{shelf.title}</h2>
          <p>{shelf.description}</p>
          <ul>
            {shelf.items.map((item) => {
              const resource = resources.find(
                (entry) => entry.title === item.resourceTitle,
              );
              return (
                <li key={item.resourceTitle}>
                  {resource ? (
                    <>
                      <a href={readerHref(resource.id, publicMode)}>
                        {item.title}
                      </a>
                      {!publicMode && (
                        <>
                          {" "}
                          ·{" "}
                          <a
                            href={`/api/knowledge/${encodeURIComponent(resource.id)}`}>
                            Download
                          </a>
                        </>
                      )}
                    </>
                  ) : (
                    <span>
                      {item.title}
                      {isLoading ? " (loading)" : " (not added yet)"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {!publicMode && (
            <a
              className="shelf-module-link"
              href={`/admin/knowledge/${shelf.id}/`}>
              Open {shelf.id} module
            </a>
          )}
        </div>
      ))}
    </section>
  );
  const moduleSection = activeModule ? (
    <section
      className="library-section"
      aria-labelledby="module-folders-heading">
      <h2 id="module-folders-heading">{activeModule.title} folders</h2>
      <div className="library-grid">
        {moduleFolders.map((folder) => {
          const count = resources.filter(
            (resource) => resource.folder === folder.path,
          ).length;
          return (
            <a
              className="library-card"
              href={`/admin/assets/?step=wiki-uploader&folder=${encodeURIComponent(folder.path)}`}
              key={folder.path}>
              <h3>{folder.label}</h3>
              <p>{folder.description}</p>
              <span>
                {count} {count === 1 ? "reference" : "references"}
              </span>
            </a>
          );
        })}
      </div>
    </section>
  ) : null;

  if (!publicMode) {
    // Owner library tools, portalled into the GemsForge Studio top bar; the studio nav and crumbs lead home (#235).
    const actions = (
      <div className="ws-actions">
        {activeModule ? (
          <>
            <a className="ws-bar-button" href="/admin/knowledge/">All modules</a>
            <a className="ws-bar-button ws-bar-primary" href="/admin/assets/?step=wiki-uploader">Manage references</a>
          </>
        ) : (
          <>
            <a className="ws-bar-button" href="/admin/knowledge/assets/">Tool assets</a>
            <a className="ws-bar-button" href="/api/knowledge/export">Download backup</a>
          </>
        )}
      </div>
    );
    return (
      <div className="knowledge-page knowledge-studio">
        {actionsSlot ? createPortal(actions, actionsSlot) : actions}
        <div className="studio-intro studio-intro-compact">
          <p className="eyebrow">Owner workspace</p>
          <h1>{title}</h1>
          <p className="lead">{lead}</p>
        </div>
        {activeModule ? (
          // Module page: its folders in the main pane, the other modules in the side panel.
          <div className="ws-grid ws-grid-aside wiki-module-grid">
            <div className="ws-pane">{moduleSection}</div>
            <nav className="ws-aside wiki-module-nav" aria-label="Wiki modules">
              <h2>Modules</h2>
              <ul>
                {sections.map((section) => (
                  <li key={section.id}>
                    <a href={`/admin/knowledge/${section.id}/`} aria-current={section.id === activeModule.id ? "page" : undefined}>
                      {section.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        ) : (
          // Catalog: browse rail | handbooks | governance and delivery shelves.
          <div className="ws-grid ws-pane-grid wiki-studio-grid">
            {rail}
            <div className="ws-pane">{handbookSection}</div>
            <div className="ws-aside wiki-shelves">{shelfSection}</div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <SiteHeader pathname="/knowledge/" />
      <main id="main" className="wrap knowledge-page">
        <div className="pagehero library-intro">
          <h1>{title}</h1>
          <p className="lead">{lead}</p>
        </div>
        {moduleSection ?? (
          // Catalog layout: a sticky browse rail beside the searchable handbook list and shelf indexes.
          <div className="wiki-catalog">
            {rail}
            <div className="wiki-catalog-main">
              {handbookSection}
              {shelfSection}
            </div>
          </div>
        )}
      </main>
      <SiteFooter wikiMode />
    </>
  );
}
