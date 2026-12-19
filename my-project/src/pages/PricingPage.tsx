import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import {
  hasStripeSubscription,
  openManageSubscription,
  openPlanCheckout,
} from "../lib/aiCheckout";
import { supabase } from "../lib/supabaseClient";
import {
  formatPlanUsd,
  PERSONAL_PLANS,
  planPriceUsd,
  yearlyPlanUsd,
  type BillingInterval,
  type PaidPersonalPlanId,
} from "../lib/personalPlans";
import "./home.css";
import "./pricing.css";

const CONTACT_HREF = "mailto:hoyoon@stanford.edu";

const COMPARE_ROWS: {
  feature: string;
  values: [string, string, string, string];
}[] = [
  { feature: "Document editor", values: ["Included", "Included", "Included", "Included"] },
  { feature: "Chrome extension", values: ["Included", "Included", "Included", "Included"] },
  {
    feature: "Form fill, form editor, and sync",
    values: ["Included", "Included", "Included", "Included"],
  },
  { feature: "AI writing report", values: ["Included", "Included", "Included", "Included"] },
  {
    feature: "Source citer",
    values: ["—", "Coming soon", "Coming soon", "Coming soon"],
  },
  {
    feature: "Research bot",
    values: ["—", "—", "Coming soon", "Coming soon"],
  },
  {
    feature: "Writing-style memory",
    values: ["—", "—", "—", "Included"],
  },
  { feature: "Auto complete", values: ["Limited", "4x", "10x", "25x"] },
  { feature: "Agent", values: ["Limited", "4x", "10x", "25x"] },
];

export function PricingPage() {
  const { user, profile, loading, refreshProfile } = useAuth();
  const [searchParams] = useSearchParams();
  const [checkoutPlan, setCheckoutPlan] = useState<
    PaidPersonalPlanId | "free" | null
  >(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [billingInterval, setBillingInterval] =
    useState<BillingInterval>("month");

  const tier = profile?.subscription_tier ?? "free";
  const billed = hasStripeSubscription(profile?.stripe_subscription_id);

  useEffect(() => {
    const previous = document.title;
    document.title = "Pricing · Padder";
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    if (loading || !user) return;
    const checkout = searchParams.get("checkout");
    if (checkout === "cancel") {
      setCheckoutNotice("Checkout canceled.");
      return;
    }
    if (checkout !== "success" && checkout !== "switched") return;

    let cancelled = false;
    void (async () => {
      if (checkout === "switched") {
        await refreshProfile();
        if (!cancelled) {
          setCheckoutNotice("Plan change saved. Downgrades start at renewal.");
        }
        return;
      }
      const sessionId = searchParams.get("session_id");
      if (sessionId) {
        const { data, error } = await supabase.functions.invoke<{
          tier?: string;
          error?: string;
        }>("confirm-checkout-session", { body: { session_id: sessionId } });
        if (cancelled) return;
        if (error || data?.error) {
          setCheckoutError(data?.error || error?.message || "Could not confirm checkout");
        } else if (data?.tier) {
          const planName =
            data.tier === "max"
              ? "Max"
              : data.tier === "plus"
                ? "Plus"
                : "Premium";
          setCheckoutNotice(`You're on ${planName} now.`);
        }
      }
      await refreshProfile();
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, user, searchParams, refreshProfile]);

  async function startCheckout(plan: PaidPersonalPlanId) {
    setCheckoutError(null);
    setCheckoutPlan(plan);
    const result = billed
      ? await openManageSubscription({
          hasStripeSubscription: true,
          plan,
          interval: billingInterval,
        })
      : await openPlanCheckout(plan, billingInterval);
    setCheckoutPlan(null);
    if (!result.ok) setCheckoutError(result.error);
  }

  async function startSwitchToFree() {
    setCheckoutError(null);
    setCheckoutPlan("free");
    const result = await openManageSubscription({
      hasStripeSubscription: billed,
      flow: "cancel",
    });
    setCheckoutPlan(null);
    if (!result.ok) setCheckoutError(result.error);
  }

  const freeCtaHref = user ? "/dashboard" : "/login";
  const freeCtaLabel = user ? "Open dashboard" : "Get started";

  return (
    <main className="home-page pricing-page">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link to="/" className="home-brand" aria-label="Padder home">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
          <div
            className="home-product-tabs home-product-tabs--nav"
            role="navigation"
            aria-label="Padder products"
          >
            <Link to="/?product=extension" className="home-product-tab">
              Extension
            </Link>
            <Link to="/?product=editor" className="home-product-tab">
              Document editor
            </Link>
            <Link to="/?product=schools" className="home-product-tab">
              Schools
            </Link>
          </div>
        </div>
        <nav className="home-nav__links" aria-label="Pricing">
          <Link to="/pricing" aria-current="page">
            Pricing
          </Link>
          <Link
            to={user ? "/dashboard" : "/login"}
            className="home-btn home-btn--primary"
            style={{ color: "white" }}
          >
            {user ? "Open dashboard" : "Get Padder"}
          </Link>
        </nav>
      </header>

      <section className="pricing-hero home-band">
        <div className="home-band__inner">
          <h1>Each plan unlocks a new writing tool</h1>
          <p className="pricing-hero__sub">
            Free is the workspace. Plus cites sources. Premium researches with
            you. Max remembers your voice.
          </p>
        </div>
      </section>

      <section className="pricing-plans" aria-label="Personal plans">
        <div className="pricing-interval" role="group" aria-label="Billing interval">
          <button
            type="button"
            className={billingInterval === "month" ? "is-active" : undefined}
            onClick={() => setBillingInterval("month")}
          >
            Monthly
          </button>
          <button
            type="button"
            className={billingInterval === "year" ? "is-active" : undefined}
            onClick={() => setBillingInterval("year")}
          >
            Yearly
            <span>2 months free</span>
          </button>
        </div>
        <div className="home-band__inner pricing-plans__grid">
          {PERSONAL_PLANS.map((plan) => {
            const isCurrentPlan = Boolean(user && tier === plan.id);
            const isCurrent = Boolean(user && billed && tier === plan.id);
            const yearly = billingInterval === "year" && plan.priceUsd > 0;
            const displayAmount = yearly
              ? yearlyPlanUsd(plan.priceUsd) / 12
              : planPriceUsd(plan, billingInterval);
            return (
              <article
                key={plan.id}
                className={
                  isCurrentPlan
                    ? "pricing-card pricing-card--featured"
                    : "pricing-card"
                }
              >
                {plan.featured ? (
                  <p className="pricing-card__badge">Most popular</p>
                ) : (
                  <p className="pricing-card__badge pricing-card__badge--spacer">
                    &nbsp;
                  </p>
                )}
                <p className="pricing-card__name">{plan.name}</p>
                <p className="pricing-card__price">
                  {formatPlanUsd(displayAmount)}
                  <span>/month</span>
                </p>
                {yearly ? (
                  <p className="pricing-card__billed">
                    {formatPlanUsd(yearlyPlanUsd(plan.priceUsd))} billed yearly
                  </p>
                ) : (
                  <p className="pricing-card__billed pricing-card__billed--spacer">
                    &nbsp;
                  </p>
                )}

                {plan.id === "free" ? (
                  billed && !isCurrentPlan ? (
                    <button
                      type="button"
                      className="home-btn home-btn--ghost"
                      disabled={loading || checkoutPlan !== null}
                      onClick={() => void startSwitchToFree()}
                    >
                      {checkoutPlan === "free" ? "Opening…" : "Switch to plan"}
                    </button>
                  ) : (
                    <Link
                      to={freeCtaHref}
                      className={
                        isCurrentPlan
                          ? "home-btn home-btn--primary"
                          : "home-btn home-btn--ghost"
                      }
                    >
                      {isCurrentPlan ? "Current plan" : freeCtaLabel}
                    </Link>
                  )
                ) : !user ? (
                  <Link to="/login" className="home-btn home-btn--ghost">
                    Get {plan.name}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={
                      isCurrentPlan
                        ? "home-btn home-btn--primary"
                        : "home-btn home-btn--ghost"
                    }
                    disabled={
                      loading || checkoutPlan !== null || Boolean(isCurrent)
                    }
                    onClick={() =>
                      void startCheckout(plan.id as PaidPersonalPlanId)
                    }
                  >
                    {checkoutPlan === plan.id
                      ? "Opening…"
                      : isCurrent
                        ? "Current plan"
                        : billed
                          ? "Switch to plan"
                          : `Get ${plan.name}`}
                  </button>
                )}

                <div className="pricing-card__usage">
                  <p className="pricing-card__usage-value">{plan.unlock}</p>
                  <p className="pricing-card__usage-label">{plan.unlockDetail}</p>
                </div>

                <ul className="pricing-card__list">
                  {plan.features.map((feature) => (
                    <li key={feature}>
                      {feature}
                      {feature === "Source citer" || feature === "Research bot" ? (
                        <span className="pricing-card__soon">Coming soon</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
        {checkoutNotice ? (
          <p className="pricing-notice" role="status">
            {checkoutNotice}
          </p>
        ) : null}
        {checkoutError ? (
          <p className="pricing-error" role="alert">
            {checkoutError}
          </p>
        ) : null}
        <p className="pricing-org-link">
          For schools and enterprise,{" "}
          <Link to="/organizations">see organization plans</Link>.
        </p>
      </section>

      <section
        className="pricing-compare"
        aria-labelledby="pricing-compare-title"
      >
        <div className="home-band__inner">
          <h2 id="pricing-compare-title">Compare plans</h2>
          <p className="pricing-compare__hint">Swipe sideways to see every plan.</p>
          <div className="pricing-table-wrap">
            <table className="pricing-table">
              <thead>
                <tr>
                  <th scope="col">Feature</th>
                  {PERSONAL_PLANS.map((plan) => (
                    <th key={plan.id} scope="col">
                      {plan.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COMPARE_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <th scope="row">{row.feature}</th>
                    {row.values.map((value, index) => (
                      <td key={PERSONAL_PLANS[index].id}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="pricing-faq" aria-labelledby="pricing-faq-title">
        <div className="home-band__inner">
          <h2 id="pricing-faq-title">Questions</h2>
          <dl className="pricing-faq__list">
            <div>
              <dt>Can I stay on Free?</dt>
              <dd>
                Yes. Free keeps the editor, Chrome extension, form tools, and
                AI writing report. Auto complete and Agent are limited each
                month.
              </dd>
            </div>
            <div>
              <dt>Is yearly cheaper?</dt>
              <dd>
                Yes. Yearly billing charges 10 months for 12 months of access,
                so Plus is $40, Premium is $80, and Max is $200 per year.
              </dd>
            </div>
            <div>
              <dt>What does each paid plan add?</dt>
              <dd>
                Plus adds Source citer. Premium adds Research bot. Max adds
                writing-style memory, so suggestions follow your voice. Each
                paid plan also includes more monthly AI than the plan below it.
              </dd>
            </div>
            <div>
              <dt>When do Source citer and Research bot ship?</dt>
              <dd>
                Both tools are still in development. Plus includes Source
                citer when it ships. Premium includes Research bot when it
                ships.
              </dd>
            </div>
            <div>
              <dt>Need Padder for a school or company?</dt>
              <dd>
                Organization plans live on a separate page.{" "}
                <Link to="/organizations">See schools and enterprise</Link>.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <footer className="home-footer">
        <div>
          <Link to="/" className="home-footer__brand">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
          <p>Writing with AI, not by AI.</p>
        </div>
        <nav className="home-footer__links" aria-label="Footer">
          <Link to="/?product=extension">Extension</Link>
          <Link to="/?product=editor">Document editor</Link>
          <Link to="/?product=schools">Schools</Link>
          <Link to="/pricing">Pricing</Link>
          <Link to="/organizations">Organizations</Link>
          <a href={CONTACT_HREF}>Contact</a>
          <Link to="/login">Sign in</Link>
        </nav>
      </footer>
    </main>
  );
}
