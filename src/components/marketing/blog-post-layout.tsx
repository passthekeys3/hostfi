import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import Image from "next/image";

export interface BlogLink {
  href: string;
  label: string;
}

export interface BlogPostLayoutProps {
  /** URL slug under /blog. */
  slug: string;
  /** Article headline (used for the h1 and Article JSON-LD). */
  headline: string;
  datePublished: string;
  dateModified: string;
  /** Name used for the last breadcrumb item (often a shortened headline). */
  breadcrumbName: string;
  /** "home" = "Back to HostFi" -> "/", "posts" = "All Posts" -> "/blog". */
  back: "home" | "posts";
  /** Text shown under the h1, e.g. "Updated February 2026 · 8 min read". */
  dateLine: string;
  cta: { title: string; text: string };
  related: BlogLink[];
  /** Heading above the comparison links (default "Compare Tools"). */
  compareHeading?: string;
  /** Comparison links; a trailing "See All Comparisons" link is always added. */
  compare: BlogLink[];
  /** The post body. */
  children: ReactNode;
}

const SITE = "https://hostfi.ai";

export function BlogPostLayout({
  slug,
  headline,
  datePublished,
  dateModified,
  breadcrumbName,
  back,
  dateLine,
  cta,
  related,
  compareHeading = "Compare Tools",
  compare,
  children,
}: BlogPostLayoutProps) {
  const url = `${SITE}/blog/${slug}`;
  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline,
    datePublished,
    dateModified,
    author: { "@type": "Organization", name: "HostFi Team" },
    publisher: {
      "@type": "Organization",
      name: "HostFi",
      logo: { "@type": "ImageObject", url: `${SITE}/logo.svg` },
    },
    url,
    image: `${SITE}/og-image.png`,
  };

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE },
      { "@type": "ListItem", position: 2, name: "Blog", item: `${SITE}/blog` },
      { "@type": "ListItem", position: 3, name: breadcrumbName, item: url },
    ],
  };

  return (
    <div className="min-h-screen bg-white">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(articleSchema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
      <header className="border-b border-gray-100 px-5 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <Image src="/logo.svg" alt="HostFi" width={32} height={32} className="w-8 h-8" />
            <span className="text-lg font-bold text-gray-900">HostFi</span>
          </Link>
          <nav className="flex items-center gap-1">
            <Link href="/blog" className="min-h-11 inline-flex items-center px-2 text-sm font-medium text-gray-700">Blog</Link>
            <Link href="/login" className="min-h-11 inline-flex items-center px-2 text-sm font-medium text-gray-700">Log in</Link>
            <Link href="/signup" className="min-h-11 inline-flex items-center px-3 bg-gray-900 text-white text-sm font-medium rounded-lg">Get Started</Link>
          </nav>
        </div>
      </header>

      <article className="max-w-3xl mx-auto px-5 py-16">
        <Link href={back === "home" ? "/" : "/blog"} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-8 transition-colors">
          <ArrowLeft className="w-3.5 h-3.5" />{back === "home" ? " Back to HostFi" : " All Posts"}
        </Link>

        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900 mb-4">{headline}</h1>
        <p className="text-gray-500 text-sm mb-12">{dateLine}</p>

        <div className="prose prose-gray max-w-none text-[15px] leading-relaxed space-y-6">
          {children}

          <BlogCta title={cta.title} text={cta.text} />

          <div className="mt-10 pt-8 border-t border-gray-200">
            <p className="text-sm font-semibold text-gray-900 mb-3">Related Reading</p>
            <LinkList links={related} />
            <p className="text-sm font-semibold text-gray-900 mb-3 mt-6">{compareHeading}</p>
            <LinkList links={[...compare, { href: "/compare", label: "See All Comparisons" }]} />
          </div>
        </div>
      </article>

      <footer className="border-t border-gray-100 px-5 py-8">
        <div className="max-w-3xl mx-auto flex items-center justify-between text-xs text-gray-400">
          <p>© 2026 HostFi. All Rights Reserved.</p>
          <div className="flex gap-1">
            <Link href="/privacy" className="min-h-11 inline-flex items-center px-2 hover:text-gray-600">Privacy</Link>
            <Link href="/terms" className="min-h-11 inline-flex items-center px-2 hover:text-gray-600">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function BlogCta({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-12 p-8 bg-gray-50 rounded-2xl border border-gray-100 text-center">
      <h3 className="text-xl font-bold text-gray-900 mb-2">{title}</h3>
      <p className="text-gray-500 text-sm mb-6">{text}</p>
      <Link href="/signup" className="inline-flex items-center gap-2 px-6 py-3 bg-gray-900 text-white font-medium rounded-xl text-sm hover:bg-gray-800 transition-colors">
        Get Started Free <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}

function LinkList({ links }: { links: BlogLink[] }) {
  return (
    <div className="space-y-2">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className="block text-sm text-teal-600 hover:text-teal-700 font-medium">
          {`${l.label} →`}
        </Link>
      ))}
    </div>
  );
}
