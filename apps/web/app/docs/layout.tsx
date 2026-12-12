import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";

import { DocsActions } from "@/components/docs/actions";
import { DocsProvider } from "@/components/docs/provider";
import { Wordmark } from "@/components/logo";
import { source } from "@/lib/source";

const Layout = ({ children }: { children: ReactNode }) => (
  <DocsProvider>
    <DocsLayout
      tree={source.getPageTree()}
      nav={{
        title: <Wordmark className="h-6" />,
        url: "/",
      }}
      sidebar={{ footer: <DocsActions /> }}
      themeSwitch={{ enabled: false }}
    >
      {children}
    </DocsLayout>
  </DocsProvider>
);

export default Layout;
