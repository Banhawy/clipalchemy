import Script from "next/script";
import { analyticsScriptConfig } from "./scripts";

/** Renders GA / Plausible tracking scripts only when their env vars are set. */
export function AnalyticsScripts() {
  const { ga, plausible } = analyticsScriptConfig();
  return (
    <>
      {plausible ? (
        <Script defer data-domain={plausible.domain} src={plausible.src} strategy="afterInteractive" />
      ) : null}
      {ga ? (
        <>
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${ga.measurementId}`}
            strategy="afterInteractive"
          />
          <Script id="ga-init" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', ${JSON.stringify(ga.measurementId)});`}
          </Script>
        </>
      ) : null}
    </>
  );
}
