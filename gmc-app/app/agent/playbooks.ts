// Case playbooks: what Fixlog does, and tells the merchant, for each kind of Google Merchant Center issue.
// Every merchant step cites the help page it comes from, or says "inference" for Fixlog's own advice.
// Google and Shopify pages read on 2026-12-16. If a page moves, change SRC once.
import { CHECK_INFO } from "../engine/run";
import { FIX, REF } from "../engine/refs";
import type { Playbook, ResumeRule, Step } from "./types";

const G = (id: string) => `https://support.google.com/merchants/answer/${id}`;
const S = (path: string) => `https://help.shopify.com/en/manual/${path}`;

export const SRC = {
  fixIssues: G("13447091"), // Fix Merchant Center policy warnings and issues (written for Shopify's Google & YouTube app)
  policies: G("6149970"), // Shopping ads and listings policies: the full list, grouped
  misrepresentation: G("6150127"),
  refundPolicy: G("12471690"),
  counterfeit: G("17233578"),
  dangerous: G("17233785"),
  dishonest: G("17234087"),
  inappropriate: G("17234031"),
  unsupported: G("17233951"),
  network: G("17234032"),
  data: G("17250717"),
  sexual: G("17233952"),
  alcohol: G("17234033"),
  copyrights: G("17233579"),
  gambling: G("17233786"),
  healthcare: G("17234034"),
  trademarks: G("17234186"),
  shopifyStatus: S("products/product-status"),
  shopifyArchive: S("products/add-update-products"),
  shopifySync: S("online-sales-channels/marketplaces/google/getting-setup/syncing-products"),
  shopifyIssues: S("online-sales-channels/marketplaces/google/getting-setup/product-disapprovals-warnings"),
} as const;

const ALL_CHECKS = Object.keys(CHECK_INFO);
const MANAGE_PUBLISHING = "Shopify admin → Products → (product) → sales channels → Manage publishing";

const SEES_STORE_ONLY =
  "Fixlog only sees your public store. Google may also use your Merchant Center data and information from outside your store.";
const CATALOG_LIMIT =
  "Fixlog reads product titles and descriptions. It can miss products or flag ones that are fine, so you make the final call.";

const AUDIT: Step = {
  text: "Google's audit list: the same business details everywhere, clear links to your shipping, refund and privacy policies, no placeholder text or broken links, a working HTTPS checkout, and identity verification in Merchant Center.",
  source: SRC.fixIssues,
};

const warned = (ref: string): Step => ({
  text: "For this policy Google sends a warning at least 7 days before any suspension. Fix it within the time in your warning email.",
  source: ref,
});

const egregious = (ref: string, more = ""): Step => ({
  text: `Google treats this as egregious: accounts are suspended without warning.${more}`,
  source: ref,
});
const ONLY_COMPELLING = " Google's misrepresentation page says accounts are only reinstated in compelling circumstances.";

const googleFix = (ref: string): Step => ({
  text: "Google's fix for this policy: remove the violating products from your product data and update your website.",
  source: ref,
});

// Taking products off Google. Paths are written the way Shopify's help pages write them.
const STOP_SENDING: Step[] = [
  {
    text: "Go through the products Fixlog flagged. Fixlog can miss products, so also search your catalog for the categories in this policy.",
    source: "inference",
  },
  {
    text: "To stop sending a product to Google: open the product, click its sales channels to open Manage publishing, deselect Google & YouTube, click Done, then Save.",
    where: MANAGE_PUBLISHING,
    source: SRC.shopifyStatus,
  },
  {
    text: "If you no longer sell the product, archive it instead.",
    where: "Shopify admin → Products → (product) → More actions → Archive product",
    source: SRC.shopifyArchive,
  },
  {
    text: "Before you request a review, check in Merchant Center that these products are gone or disapproved. Shopify doesn't say how long removal takes.",
    source: "inference",
  },
];

const PRODUCTS_GONE: ResumeRule = {
  autoCheck: "flagged_products_gone",
  askMerchant: "Some flagged products are still on your store. Did you stop sending them to Google (deselect Google & YouTube)?",
};

const CHECK_ANYWAY: ResumeRule = {
  autoCheck: "none",
  askMerchant:
    "Google may not reinstate accounts for this issue. Do you want Fixlog to check the rest of your store anyway, so an appeal covers everything?",
};

// Restricted content is allowed under rules. These five share one shape until each gets its own rules.
function restricted(id: string, title: string, issueNames: string[], ref: string): Playbook {
  return {
    id,
    title,
    family: "restricted",
    issueNames,
    policyRef: ref,
    egregious: "unverified",
    mode: "pause_for_merchant",
    checks: [],
    workers: ["find_policy_products"],
    categories: [title],
    steps: [
      {
        text: `${title}: this is restricted content, not prohibited. Google allows it only when you follow the rules on its policy page.`,
        source: SRC.policies,
      },
      { text: "Either meet those rules for each flagged product or stop sending the product to Google.", source: ref },
      ...STOP_SENDING,
    ],
    resume: { autoCheck: "none", askMerchant: "Did you meet the policy's rules for these products, or stop sending them to Google?" },
    limits: [CATALOG_LIMIT, "Fixlog doesn't check country or age rules."],
  };
}

// Healthcare and medicines: the family playbook (no part named) and its parts share these.
const HEALTH_CATEGORIES = [
  "Prescription and behind-the-counter drugs",
  "Over-the-counter medication",
  "Unapproved substances",
  "Abortion",
  "Birth control products",
  "Pet pharmaceuticals",
  "HIV home tests",
];
const PHARMACY_CATEGORIES = [
  "Prescription drugs offered without a prescription",
  "Prescription drugs sold to places where the store isn't licensed",
  "Prescription opioid painkillers",
];
const HEALTH_RULES: Step[] = [
  {
    text: "Prescription drugs: online pharmacies must be accredited (LegitScript, NABP or .pharmacy) and then apply for Google certification. Only the US and Canada are allowed.",
    source: SRC.healthcare,
  },
  {
    text: "Over-the-counter medicine is allowed in the US without certification. Other countries have their own rules on Google's page.",
    source: SRC.healthcare,
  },
  { text: "Unapproved substances are mostly not allowed. Stop sending them to Google.", source: SRC.healthcare },
];
const HEALTH_RESUME: ResumeRule = {
  autoCheck: "flagged_products_gone",
  askMerchant: "Some flagged products are still on your store. Did you stop sending them to Google, or do they meet the rules for your country?",
};
const HEALTH_LIMITS = [CATALOG_LIMIT, "Rules differ by country. Fixlog doesn't check country rules."];

// Abuse of the network: the family playbook (no part named) and its non-egregious parts share these.
const NETWORK_WARNED: Step = {
  text: "Compromised sites, unwanted software and unfair advantage get a warning at least 7 days before any suspension.",
  source: SRC.network,
};
const COMPROMISED_FIX: Step = {
  text: "For a compromised site: remove code or apps you didn't add, and check your theme for scripts you don't recognize.",
  source: "inference",
};
const NO_MALWARE_SCAN = "Fixlog can't scan your site for malware.";

export const PLAYBOOKS: Playbook[] = [
  // ── Misrepresentation ──────────────────────────────────────────────────────────────────────────
  {
    id: "MIS-GENERAL",
    title: "Misrepresentation (no part named)",
    family: "misrepresentation",
    issueNames: ["misrepresentation"],
    policyRef: SRC.misrepresentation,
    egregious: "some",
    mode: "fix_on_site",
    checks: ALL_CHECKS,
    workers: ["compare_identity", "read_policy_terms", "find_template_text", "find_claims"],
    steps: [
      {
        text: "Google often doesn't say which part of the policy it found. Fixlog checks every part it can see: who you are, contact details, policies, prices, stock and claims.",
        source: "inference",
      },
      AUDIT,
      { text: "Fix every Fail first, then every Warn.", source: "inference" },
      {
        text: "If your account was suspended without a warning email, Google may have found an egregious part of this policy, such as a false identity or hidden fees. Website fixes alone may not be enough.",
        source: SRC.misrepresentation,
      },
    ],
    limits: [SEES_STORE_ONLY],
  },
  {
    id: "MIS-CONTACT",
    title: "Insufficient contact information",
    family: "misrepresentation",
    issueNames: ["insufficient contact information"],
    policyRef: SRC.fixIssues,
    egregious: false,
    mode: "fix_on_site",
    checks: ["CON-01", "CON-02", "CON-03", "CON-04", "ABT-01", "ID-01"],
    workers: ["compare_identity"],
    steps: [
      {
        text: "Show your legal business name, physical address, phone number and email on your store. They must match your Merchant Center settings.",
        where: FIX.pages,
        source: SRC.fixIssues,
      },
      { text: "Check the same details in Merchant Center.", where: FIX.gmcBusinessInfo, source: SRC.fixIssues },
      { text: "Link your contact page from the footer menu.", where: FIX.navigation, source: REF.editorial },
      { text: "Use an email address on your store's domain if you can.", source: REF.businessInfo },
    ],
    limits: [SEES_STORE_ONLY],
  },
  {
    id: "MIS-REFUND",
    title: "Missing return and refund policy",
    family: "misrepresentation",
    issueNames: ["missing return and refund policy"],
    policyRef: SRC.refundPolicy,
    egregious: false,
    mode: "fix_on_site",
    checks: ["RET-01", "RET-02", "POL-02"],
    workers: ["read_policy_terms", "find_template_text", "draft_policy"],
    steps: [
      { text: "Publish a return and refund policy.", where: FIX.refund, source: SRC.refundPolicy },
      {
        text: "State the return window, how to start a return, who pays return shipping, any restocking fee, and how and when refunds are paid. Hiding refund limits or fees is an egregious part of the misrepresentation policy.",
        source: SRC.misrepresentation,
      },
      { text: "Link the policy from your footer menu.", where: FIX.navigation, source: REF.editorial },
      { text: "Add your return policy in Merchant Center too.", source: "inference" },
    ],
    limits: ["Policy drafts are templates, not legal advice. Check them before you publish."],
  },
  {
    id: "MIS-BUSINESS",
    title: "Unacceptable business practices",
    family: "misrepresentation",
    parent: "MIS-GENERAL",
    issueNames: ["unacceptable business practices"],
    policyRef: SRC.misrepresentation,
    egregious: true,
    mode: "appeal_only",
    checks: ["ID-01", "ID-02", "CON-03", "CON-04", "ABT-01", "SHP-01", "TRU-01"],
    workers: ["compare_identity", "find_template_text", "read_policy_terms", "find_claims"],
    steps: [
      egregious(SRC.misrepresentation, ONLY_COMPELLING),
      {
        text: "Google's examples include a false identity, business name or contact details; impersonating brands; hiding where your business is or where orders ship from; implying an affiliation or endorsement; and refusing refunds your policy allows.",
        source: SRC.misrepresentation,
      },
      {
        text: "Make your store show who you are and where orders ship from, and remove badges or wording that imply an affiliation you don't have.",
        source: SRC.misrepresentation,
      },
      {
        text: "If you think Google made a mistake, appeal with documents that show your business is real, such as a business registration and supplier invoices.",
        source: "inference",
      },
    ],
    resume: CHECK_ANYWAY,
    limits: [SEES_STORE_ONLY],
  },
  {
    id: "MIS-PRICING",
    title: "Dishonest pricing and transaction conditions",
    family: "misrepresentation",
    parent: "MIS-GENERAL",
    issueNames: ["dishonest pricing and transaction conditions", "dishonest pricing"],
    policyRef: SRC.misrepresentation,
    egregious: true,
    mode: "appeal_only",
    checks: ["PRC-01", "PRC-02", "PRC-03", "SHP-01", "RET-01", "RET-02"],
    workers: ["read_policy_terms", "find_claims"],
    steps: [
      egregious(SRC.misrepresentation, ONLY_COMPELLING),
      {
        text: "Show the full price before checkout, including taxes, fees and how payment works (for example a subscription).",
        source: SRC.misrepresentation,
      },
      {
        text: "State delivery times, refund limits, restocking fees and international return shipping costs in your policies.",
        where: FIX.policies,
        source: SRC.misrepresentation,
      },
      { text: "Remove inflated 'was' prices and discounts that never really applied.", source: "inference" },
    ],
    resume: CHECK_ANYWAY,
    limits: [SEES_STORE_ONLY, "Fixlog can't see your checkout, so it can't check fees added there."],
  },
  {
    id: "MIS-UNAVAILABLE",
    title: "Unavailable offers",
    family: "misrepresentation",
    parent: "MIS-GENERAL",
    issueNames: ["unavailable offers"],
    policyRef: SRC.misrepresentation,
    egregious: false,
    mode: "fix_on_site",
    checks: ["PRC-02", "PRC-03", "SHP-01"],
    workers: ["read_policy_terms", "compare_identity"],
    steps: [
      warned(SRC.misrepresentation),
      {
        text: "Only show products as in stock when you can ship them, and keep the stock status on the page the same as what Google gets.",
        source: SRC.misrepresentation,
      },
      {
        text: "Say where orders ship from and how long delivery takes. Don't imply local stock or fast delivery you can't meet.",
        where: FIX.shipping,
        source: SRC.misrepresentation,
      },
    ],
    limits: [SEES_STORE_ONLY],
  },
  {
    id: "MIS-CLAIMS",
    title: "Unreliable claims",
    family: "misrepresentation",
    parent: "MIS-GENERAL",
    issueNames: ["unreliable claims"],
    policyRef: SRC.misrepresentation,
    egregious: false,
    mode: "fix_on_site",
    checks: ["CLM-01", "TRU-01"],
    workers: ["find_claims"],
    steps: [
      warned(SRC.misrepresentation),
      {
        text: "Remove claims that are improbable or that a buyer can't check, such as miracle cures or guaranteed results.",
        where: `${FIX.products} (descriptions)`,
        source: SRC.misrepresentation,
      },
      { text: "Check product titles and your home page too, not only descriptions.", source: "inference" },
    ],
    limits: ["Fixlog reads text, not images."],
  },
  {
    id: "MIS-MEDIA",
    title: "Manipulated media",
    family: "misrepresentation",
    parent: "MIS-GENERAL",
    issueNames: ["manipulated media"],
    policyRef: SRC.misrepresentation,
    egregious: false,
    mode: "fix_on_site",
    checks: [],
    workers: [],
    steps: [
      warned(SRC.misrepresentation),
      { text: "Replace images or videos that were edited in a way that misleads buyers.", source: SRC.misrepresentation },
    ],
    limits: ["Fixlog doesn't check images or videos."],
  },

  // ── Prohibited content: the merchant takes products off Google, then Fixlog continues ──────────
  {
    id: "PRO-DANGEROUS",
    title: "Dangerous products",
    family: "prohibited",
    issueNames: ["dangerous products"],
    policyRef: SRC.dangerous,
    egregious: false,
    mode: "pause_for_merchant",
    checks: [],
    workers: ["find_policy_products"],
    categories: [
      "Explosives",
      "Guns, gun parts, and related products",
      "Other weapons",
      "Recreational drugs",
      "Sodium nitrite",
      "Tobacco",
      "Consumer advisories",
    ],
    steps: [warned(SRC.dangerous), googleFix(SRC.dangerous), ...STOP_SENDING],
    resume: PRODUCTS_GONE,
    limits: [CATALOG_LIMIT],
  },
  {
    id: "PRO-COUNTERFEIT",
    title: "Counterfeit products",
    family: "prohibited",
    issueNames: ["counterfeit products", "counterfeit goods"],
    policyRef: SRC.counterfeit,
    egregious: true,
    mode: "appeal_only",
    checks: ["TRU-01"],
    workers: ["find_policy_products"],
    categories: [
      "Products described as a knock off, replica, imitation, clone, faux or fake version of a brand",
      "Non-genuine products that mimic brand features",
    ],
    steps: [
      egregious(SRC.counterfeit, " Google's page says such merchants won't be allowed to list Shopping content again."),
      { text: "If a flagged product copies a brand, remove it from your store and your product data.", source: SRC.counterfeit },
      { text: "Don't describe products with words like knock off, replica, imitation, clone or fake.", source: SRC.counterfeit },
      ...STOP_SENDING.slice(1, 3),
      {
        text: "If Google made a mistake and your products are genuine, appeal with proof such as invoices from the brand or an authorized distributor.",
        source: "inference",
      },
    ],
    resume: {
      autoCheck: "flagged_products_gone",
      askMerchant: "Some flagged products are still on your store. Are they genuine, and can you prove it (for example with invoices)?",
    },
    limits: [CATALOG_LIMIT],
  },
  {
    id: "PRO-DISHONEST",
    title: "Products that enable dishonest behavior",
    family: "prohibited",
    issueNames: ["enabling dishonest behavior", "products that enable dishonest behavior"],
    policyRef: SRC.dishonest,
    egregious: false,
    mode: "pause_for_merchant",
    checks: [],
    workers: ["find_policy_products"],
    categories: [
      "Products that help users mislead others (fake documents, drug-test aids, academic dishonesty, falsified user activity)",
      "Products for unauthorized access to or changes in systems, devices or property (hacking devices, game cheats, radar jammers)",
      "Products to track or monitor another person without their authorization (spyware, GPS trackers marketed for spying)",
    ],
    steps: [
      warned(SRC.dishonest),
      googleFix(SRC.dishonest),
      { text: "Products for parents to track or monitor their underage children are allowed.", source: SRC.dishonest },
      ...STOP_SENDING,
    ],
    resume: PRODUCTS_GONE,
    limits: [CATALOG_LIMIT],
  },
  {
    id: "PRO-INAPPROPRIATE",
    title: "Inappropriate content",
    family: "prohibited",
    issueNames: ["inappropriate content"],
    policyRef: SRC.inappropriate,
    egregious: "some",
    mode: "pause_for_merchant",
    checks: [],
    workers: ["find_policy_products"],
    categories: [
      "Dangerous or derogatory content",
      "Sexually explicit content",
      "Shocking content",
      "Sensitive events",
      "Animal cruelty",
      "Hacked political materials",
    ],
    steps: [googleFix(SRC.inappropriate), ...STOP_SENDING],
    resume: PRODUCTS_GONE,
    limits: [CATALOG_LIMIT, "Fixlog doesn't handle cases about child sexual abuse and exploitation."],
  },
  {
    id: "PRO-UNSUPPORTED",
    title: "Unsupported Shopping content",
    family: "prohibited",
    issueNames: ["unsupported shopping content"],
    policyRef: SRC.unsupported,
    egregious: false,
    mode: "pause_for_merchant",
    checks: [],
    workers: ["find_policy_products"],
    categories: [
      "Ticket sales",
      "Vehicles",
      "Financial products",
      "eBooks and digital books (not audiobooks)",
      "Currency",
      "Open-loop gift cards",
      "Services",
      "Immovable property",
      "Recurring billing",
      "Billing processed by product software",
    ],
    steps: [
      warned(SRC.unsupported),
      googleFix(SRC.unsupported),
      { text: "These products can usually stay in your store. They just can't be listed on Google Shopping.", source: "inference" },
      ...STOP_SENDING,
    ],
    resume: PRODUCTS_GONE,
    limits: [CATALOG_LIMIT],
  },

  // ── Restricted content: allowed under rules ─────────────────────────────────────────────────────
  {
    id: "RES-HEALTH-GENERAL",
    title: "Healthcare and medicines (no part named)",
    family: "restricted",
    issueNames: ["healthcare and medicines", "healthcare & medicines"],
    policyRef: SRC.healthcare,
    egregious: "some",
    mode: "pause_for_merchant",
    checks: ["CLM-01"],
    workers: ["find_policy_products"],
    categories: [...HEALTH_CATEGORIES, ...PHARMACY_CATEGORIES],
    steps: [
      {
        text: "Your notice doesn't say which part of this policy Google found, so Fixlog looks for products in every part.",
        source: "inference",
      },
      ...HEALTH_RULES,
      {
        text: "Unauthorized pharmacies and prescription opioid painkillers are egregious: accounts are suspended without warning. For the other parts, Google sends a warning at least 7 days before any suspension.",
        source: SRC.healthcare,
      },
      ...STOP_SENDING,
    ],
    resume: HEALTH_RESUME,
    limits: HEALTH_LIMITS,
  },
  {
    id: "RES-HEALTH",
    title: "Healthcare and medicines",
    family: "restricted",
    parent: "RES-HEALTH-GENERAL",
    issueNames: [
      "unapproved substances",
      "prescription and behind-the-counter drugs",
      "over-the-counter medication",
      "pet pharmaceuticals",
      "birth control products",
      "hiv home tests",
    ],
    policyRef: SRC.healthcare,
    egregious: false,
    mode: "pause_for_merchant",
    checks: ["CLM-01"],
    workers: ["find_policy_products"],
    categories: HEALTH_CATEGORIES,
    steps: [
      ...HEALTH_RULES,
      warned(SRC.healthcare),
      ...STOP_SENDING,
    ],
    resume: HEALTH_RESUME,
    limits: HEALTH_LIMITS,
  },
  {
    id: "RES-PHARMACY",
    title: "Unauthorized pharmacies or prescription opioids",
    family: "restricted",
    parent: "RES-HEALTH-GENERAL",
    issueNames: ["unauthorized pharmacies", "promotion of unauthorized pharmacies", "prescription opioid painkillers"],
    policyRef: SRC.healthcare,
    egregious: true,
    mode: "appeal_only",
    checks: [],
    workers: ["find_policy_products"],
    categories: PHARMACY_CATEGORIES,
    steps: [
      egregious(SRC.healthcare),
      {
        text: "Selling prescription drugs without a prescription, or to places where you aren't licensed, counts as an unauthorized pharmacy. Prescription opioid painkillers aren't allowed.",
        source: SRC.healthcare,
      },
      ...STOP_SENDING,
      { text: "If Google made a mistake, appeal with your pharmacy accreditation and Google certification.", source: "inference" },
    ],
    resume: {
      autoCheck: "flagged_products_gone",
      askMerchant: "Some flagged products are still on your store. Are you an accredited pharmacy with Google certification?",
    },
    limits: [CATALOG_LIMIT],
  },
  restricted("RES-SEXUAL", "Sexual content", ["sexual content", "adult content"], SRC.sexual),
  restricted("RES-ALCOHOL", "Alcohol", ["alcohol policy", "alcoholic beverages"], SRC.alcohol),
  restricted("RES-COPYRIGHT", "Copyrights", ["copyrights policy", "copyright infringement", "copyrighted content"], SRC.copyrights),
  restricted("RES-GAMBLING", "Gambling-related content", ["gambling-related content"], SRC.gambling),
  restricted("RES-TRADEMARK", "Trademarks", ["trademarks policy", "trademark infringement"], SRC.trademarks),

  // ── Prohibited practices ───────────────────────────────────────────────────────────────────────
  {
    id: "PRA-NETWORK-GENERAL",
    title: "Abuse of the network (no part named)",
    family: "practices",
    issueNames: ["abuse of the network", "abusing the shopping network"],
    policyRef: SRC.network,
    egregious: "some",
    mode: "fix_on_site",
    checks: ["SITE-02", "SITE-04"],
    workers: [],
    steps: [
      {
        text: "Your notice doesn't name a part of this policy. Each part has its own rules on Google's page: compromised sites, unwanted software, unfair advantage, low-value listings, circumventing systems, linked accounts and malicious software.",
        source: SRC.network,
      },
      NETWORK_WARNED,
      {
        text: "Circumventing systems, linked accounts and malicious software are egregious: accounts are suspended without warning.",
        source: SRC.network,
      },
      COMPROMISED_FIX,
    ],
    limits: [NO_MALWARE_SCAN],
  },
  {
    id: "PRA-NETWORK",
    title: "Compromised sites, unwanted software, unfair advantage or low-value listings",
    family: "practices",
    parent: "PRA-NETWORK-GENERAL",
    issueNames: [
      "compromised sites",
      "unwanted software",
      "unfair advantage",
      "low-value listings",
    ],
    policyRef: SRC.network,
    egregious: "unverified", // the 7-day warning is on record for the first three parts only
    mode: "fix_on_site",
    checks: ["SITE-02", "SITE-04"],
    workers: [],
    steps: [
      {
        text: "Find the part your notice names: compromised sites, unwanted software, unfair advantage and low-value listings each have their own rules on Google's page.",
        source: SRC.network,
      },
      NETWORK_WARNED,
      COMPROMISED_FIX,
    ],
    limits: [NO_MALWARE_SCAN],
  },
  {
    id: "PRA-EGREGIOUS",
    title: "Circumventing systems, linked accounts or malicious software",
    family: "practices",
    parent: "PRA-NETWORK-GENERAL",
    issueNames: ["circumventing systems", "linked account suspension", "malicious software"],
    policyRef: SRC.network,
    egregious: true,
    mode: "appeal_only",
    checks: ["SITE-04"],
    workers: [],
    steps: [
      egregious(SRC.network),
      {
        text: "Fixlog can't see what Google saw here, such as other accounts linked to you or pages shown differently to Google.",
        source: "inference",
      },
      { text: "Appeal only if you can explain and document why Google is wrong.", source: "inference" },
    ],
    resume: CHECK_ANYWAY,
    limits: ["Fixlog can't see your other accounts or what Google's crawler saw."],
  },
  {
    id: "PRA-DATA",
    title: "Data collection and use",
    family: "practices",
    issueNames: ["data collection and use", "data collection & use", "inadequate data security", "misusing personal information"],
    policyRef: SRC.data,
    egregious: false,
    mode: "fix_on_site",
    checks: ["POL-01", "SITE-04"],
    workers: [],
    steps: [
      warned(SRC.data),
      {
        text: "Google's parts of this policy: inadequate data security, misusing personal information, and European user consent (Shopping ads only).",
        source: SRC.data,
      },
      { text: "Publish a privacy policy and link it from your footer.", where: FIX.policies, source: REF.trust },
      {
        text: "Collect personal and payment details only through Shopify's checkout. Remove other forms that ask for sensitive data.",
        source: "inference",
      },
    ],
    limits: ["Fixlog can't see forms or scripts that apps add."],
  },

  // ── Site and product data ─────────────────────────────────────────────────────────────────────
  {
    id: "SITE-QUALITY",
    title: "Website needs improvement",
    family: "site",
    issueNames: ["website needs improvement", "editorial requirements"],
    policyRef: REF.editorial,
    egregious: false,
    mode: "fix_on_site",
    checks: ["SITE-01", "SITE-02", "SITE-03", "SITE-04", "POL-01", "POL-02", "ABT-01", "CON-01", "ID-01", "RET-01", "SHP-01"],
    workers: ["find_template_text", "compare_identity"],
    steps: [AUDIT, { text: "Remove password protection so Google can see your store.", where: FIX.preferences, source: REF.editorial }],
    limits: [SEES_STORE_ONLY],
  },
  {
    id: "SITE-LANDING",
    title: "Unavailable landing page",
    family: "site",
    issueNames: ["unavailable landing page"],
    policyRef: REF.editorial,
    egregious: false,
    mode: "fix_on_site",
    checks: ["SITE-02", "SITE-04"],
    workers: [],
    steps: [
      {
        text: "Make sure each flagged product is available to both Online Store and Google & YouTube.",
        where: MANAGE_PUBLISHING,
        source: SRC.shopifySync,
      },
      { text: "Remove password protection so Google can open your pages.", where: FIX.preferences, source: REF.editorial },
    ],
    limits: ["Fixlog samples a few products; it doesn't open every product page."],
  },
  {
    id: "TECH-MISMATCH",
    title: "Price or stock doesn't match",
    family: "site",
    issueNames: ["mismatched product price", "price mismatch", "mismatched availability", "availability mismatch"],
    policyRef: REF.priceMismatch,
    egregious: false,
    mode: "fix_on_site",
    checks: ["PRC-01", "PRC-02", "PRC-03"],
    workers: [],
    steps: [
      { text: "Make the price and stock status on each product page match what your product data sends to Google.", source: REF.priceMismatch },
      {
        text: "If your theme loads the price with JavaScript, Google's crawler may not see it. Fixlog's PRC-02 check shows whether the price is in the page HTML.",
        source: "inference",
      },
    ],
    limits: ["Fixlog samples a few products; it doesn't open every product page."],
  },

  // ── Fallback ───────────────────────────────────────────────────────────────────────────────────
  {
    id: "OTHER",
    title: "An issue Fixlog has no playbook for",
    family: "other",
    issueNames: [],
    policyRef: SRC.fixIssues,
    egregious: "unverified",
    mode: "fix_on_site",
    checks: ALL_CHECKS,
    workers: ["compare_identity", "find_template_text", "find_claims"],
    steps: [
      {
        text: "Fixlog doesn't have instructions for this issue yet. It still checks your whole store against Google's website requirements.",
        source: "inference",
      },
      { text: "Open the issue in Merchant Center (Needs attention) and follow Google's guide to fixing policy issues.", source: SRC.fixIssues },
    ],
    limits: [SEES_STORE_ONLY],
  },
];

export const PLAYBOOK_BY_ID: Record<string, Playbook | undefined> = Object.fromEntries(PLAYBOOKS.map((p) => [p.id, p]));

// Shown once every issue is handled, before the merchant asks Google for a review.
export const REVIEW_STEPS: Step[] = [
  { text: "Google needs every issue fixed before a review. Fixing doesn't start a review by itself.", source: SRC.shopifyIssues },
  {
    text: "Request the review: open the Google & YouTube channel, go to Settings, and under your Google account select Request review. Fill in the form and submit it.",
    where: "Shopify admin → Sales channels → Google & YouTube → Settings",
    source: SRC.fixIssues,
  },
  {
    text: "Reviews typically take up to 3–7 business days. After an unsuccessful review Google can start a cool-down, and it may get longer after each one.",
    source: SRC.fixIssues,
  },
  { text: "The cool-down end date is in Merchant Center under Needs attention → View setup and policy issues.", source: SRC.fixIssues },
];
