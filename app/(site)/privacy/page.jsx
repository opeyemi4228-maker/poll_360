import Link from "next/link";

import { site } from "@/lib/site";

/**
 * The privacy policy.
 *
 * ── WHY IT IS WRITTEN THE WAY IT IS ────────────────────────────────────────
 * Every sentence here has to be true of the code as it stands. A policy that
 * promises what the product does not do is worse than none, because the first
 * person who checks it finds the gap and stops believing the rest of the
 * site. So it names what is actually collected (lib/whatsapp-gate.js,
 * components/agent/*, lib/picture.js), what is sealed (lib/crypto.js), and
 * which outside services actually receive anything (lib/sheet-claude.js,
 * lib/sheet-vision.js, lib/publish.js, the WhatsApp webhook). When one of
 * those changes, this page changes with it.
 *
 * ── WHY #delete HAS ITS OWN ANCHOR ─────────────────────────────────────────
 * Meta asks a WhatsApp app for a privacy policy address and for "data deletion
 * instructions". Both point here: /privacy and /privacy#delete.
 *
 * Plain language throughout, for the agents who will read it on a phone.
 * ───────────────────────────────────────────────────────────────────────────
 */

const UPDATED = "22 December 2026";

export const metadata = {
  title: "Privacy policy",
  description:
    "What Poll360 collects from agents, staff and WhatsApp users, why, who else sees it, how long it is kept, and how to have it deleted.",
  alternates: { canonical: "/privacy" },
};

const contents = [
  ["short", "The short version"],
  ["who", "Who we are"],
  ["collect", "What we collect"],
  ["whatsapp", "WhatsApp"],
  ["why", "Why we use it"],
  ["share", "Who else sees it"],
  ["protect", "How we protect it"],
  ["keep", "How long we keep it"],
  ["rights", "Your rights"],
  ["delete", "Deleting your information"],
  ["cookies", "Cookies"],
  ["children", "Children"],
  ["changes", "Changes to this policy"],
  ["contact", "Contact us"],
];

export default function PrivacyPage() {
  const email = site.contact.access;

  return (
    <article className="section">
      <div className="shell">
        {/* ------------------------------------------------------- heading */}
        <header>
          <div className="rule" />
          <p className="eyebrow mt-6">Privacy policy</p>
          <h1 className="mt-5 max-w-[18ch] text-fluid-4xl">
            What we hold about you, and why
          </h1>
          <p className="prose-body mt-6">
            Poll360 counts an election alongside the official count. To do that it needs to know
            who is standing in each polling unit and what they saw. This page sets out exactly
            what we collect, what we do with it, who else sees it, and how you can have it
            removed.
          </p>
          <p className="tag mt-8 text-[var(--content-muted)]">Last updated {UPDATED}</p>
        </header>

        <div className="mt-16 grid gap-14 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-20">
          {/* ------------------------------------------------------- contents */}
          <nav aria-label="On this page" className="lg:sticky lg:top-28 lg:self-start">
            <p className="tag text-[var(--content-muted)]">On this page</p>
            <ol className="mt-4 space-y-0.5 border-l border-[var(--hairline)]">
              {contents.map(([id, label], i) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="-ml-px flex gap-3 border-l border-transparent py-1.5 pl-4 text-[0.9375rem] leading-snug text-[var(--content-muted)] transition-colors hover:border-[var(--rule-color)] hover:text-[var(--content)]"
                  >
                    <span className="figure text-accent">{String(i + 1).padStart(2, "0")}</span>
                    {label}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {/* ---------------------------------------------------------- body */}
          <div className="min-w-0 max-w-[68ch]">
            <Part id="short" n={1} title="The short version">
              <ul className="grid gap-px border border-[var(--hairline)] bg-[var(--hairline)] sm:grid-cols-2">
                {[
                  ["We collect little", "Your name, phone number and polling unit, and what you file from it."],
                  ["We never sell it", "Not to anybody, at any price. We do not show adverts."],
                  ["Strangers are ignored", "Messages from WhatsApp numbers we do not know are not read, kept or answered."],
                  ["Sensitive reports are sealed", "Incident reports and result-sheet photographs are locked away with encryption."],
                  ["Results are published, people are not", "Vote figures go on air. Agents' names and numbers do not."],
                  ["You can ask us to delete it", "Write to us and we will tell you what we hold and remove what we can."],
                ].map(([head, body]) => (
                  <li key={head} className="bg-[var(--surface)] p-5">
                    <p className="font-semibold text-[var(--content)]">{head}</p>
                    <p className="mt-1.5 text-[0.9375rem] leading-relaxed">{body}</p>
                  </li>
                ))}
              </ul>
            </Part>

            <Part id="who" n={2} title="Who we are">
              <p>
                Poll360 is built and run by {site.poweredBy}. It is used by election situation
                rooms, campaigns, observer groups and newsrooms in Nigeria to run an independent
                count of polling unit results.
              </p>
              <p>
                Poll360 is not an electoral commission and publishes no official result. The
                organisation running a situation room decides who is invited to work in it and who
                is approved as an agent. We run the system on its behalf and are responsible for
                how the information in it is kept.
              </p>
            </Part>

            <Part id="collect" n={3} title="What we collect">
              <p>
                We only collect what the count needs. Depending on how you use Poll360, that is:
              </p>
              <Dl
                rows={[
                  [
                    "If you are a polling unit agent",
                    "Your name and phone number, the state, local government, ward and polling unit you are assigned to, and the sign-in code you are given. If you sign in with Rise Up Naija (RUN), we receive your verified identity from RUN. We never see your RUN password.",
                  ],
                  [
                    "What you file on the day",
                    "The figures you read off the result sheet, photographs of the sheet, updates on how voting is going, and any situation you report, with its description and photograph.",
                  ],
                  [
                    "Where you are, only when you choose",
                    "When you check in or press SOS, your phone shares its location with us so the room can find you. We do not track you in the background. A photograph can also carry the place and time it was taken, and we read these to check that a sheet was photographed where and when it says.",
                  ],
                  [
                    "If you work in a situation room",
                    "Your name, email address or phone number, your role, and a record of what you did in the system, so that every decision can be traced to the person who made it. Passwords are stored in a form that cannot be turned back into the password.",
                  ],
                  [
                    "If you just visit the website",
                    "Nothing that identifies you. Our hosting provider keeps short-lived technical logs, such as the address a request came from, to keep the site running and secure.",
                  ],
                ]}
              />
            </Part>

            <Part id="whatsapp" n={4} title="WhatsApp">
              <p>
                Agents and staff can send results, photographs and reports to Poll360 on
                WhatsApp. This works through WhatsApp Business, provided by Meta.
              </p>
              <ul className="list">
                <li>
                  <strong>Registered numbers only.</strong> When a message arrives we first check
                  whether the number belongs to an approved agent or an active staff member. If
                  it does not, the message is ignored: we do not read it, keep it, forward it or
                  reply.
                </li>
                <li>
                  <strong>Waiting for approval.</strong> If your number is registered but not yet
                  approved, you get one reply telling you so, and nothing you sent is kept.
                </li>
                <li>
                  <strong>Approved.</strong> Your messages, photographs and any location you share
                  are handled like anything filed in the app: checked, shown to the situation
                  room, and passed to Data Bank, the secure record that holds the evidence behind
                  every result.
                </li>
              </ul>
              <p>
                Meta handles your messages while they travel, under{" "}
                <ExternalLink href="https://www.whatsapp.com/legal/privacy-policy">
                  WhatsApp&rsquo;s own privacy policy
                </ExternalLink>
                . We do not use WhatsApp to send marketing, and we only message you about the work
                you are doing for the count.
              </p>
            </Part>

            <Part id="why" n={5} title="Why we use it">
              <Dl
                rows={[
                  ["To run the count", "To add up results, show which polling units have reported, and check each result against its photographed sheet."],
                  ["To keep agents safe", "To send help when an agent reports a threat or presses SOS."],
                  ["To know who filed what", "So every result can be traced to a named person, and nobody can check their own work."],
                  ["To keep the system secure", "To stop people pretending to be agents, and to investigate misuse."],
                  ["To meet the law", "To keep records an election tribunal or regulator may lawfully ask for."],
                ]}
              />
              <p>
                We rely on your agreement when you sign up or message us, on our legitimate interest
                in running an accurate and safe count, and on our legal obligations, as the Nigeria
                Data Protection Act 2023 allows. We do not use your information for advertising,
                and we do not make decisions about you by computer alone: a person approves every
                agent and reviews every flagged result.
              </p>
            </Part>

            <Part id="share" n={6} title="Who else sees it">
              <p>
                <strong>We never sell your information.</strong> We share it only where the work
                needs it:
              </p>
              <Dl
                rows={[
                  ["The situation room", "The people working in the room you are assigned to see what you file and how to reach you. What each person sees depends on their role."],
                  ["Data Bank and Agent360", "Our own linked systems that hold the evidence record, the agent list, check-ins and SOS alerts."],
                  ["Hosting and storage", "Vercel runs the website and Neon stores the database. Both process data only on our instructions."],
                  ["Reading result sheets", "Photographs of result sheets may be read by Anthropic (Claude) or Google Cloud Vision to suggest the figures. An agent always confirms them. These services do not use our data to train their systems."],
                  ["Maps", "Google Maps draws the maps in the situation room."],
                  ["WhatsApp", "Meta carries messages sent to and from our WhatsApp number."],
                  ["The public", "Vote totals, with the share of polling units behind them, may be published on our site and on social media. Agents' names, phone numbers and locations are never published."],
                  ["When the law requires it", "To a court, tribunal or regulator, when we are legally required to."],
                ]}
              />
              <p>
                Some of these providers store data outside Nigeria. Where they do, we use providers
                with recognised safeguards in place, as the Nigeria Data Protection Act requires.
              </p>
            </Part>

            <Part id="protect" n={7} title="How we protect it">
              <ul className="list">
                <li>Incident reports, which can name people and places, and the links to result-sheet photographs are stored encrypted.</li>
                <li>Phone numbers are not encrypted, because we need to recognise the number a WhatsApp message comes from. They are visible only to staff whose role needs them, and never published.</li>
                <li>Everything travels over encrypted connections.</li>
                <li>Every message reaching our WhatsApp number is checked to prove it really came from WhatsApp.</li>
                <li>Sign-in codes are not the polling unit code printed on the sheet, so holding a sheet does not let somebody sign in as its agent.</li>
                <li>Access is limited by role, and every action is recorded against the person who took it.</li>
              </ul>
              <p>
                No system is perfectly secure. If a breach puts your information at risk, we will
                tell you and the Nigeria Data Protection Commission as the law requires.
              </p>
            </Part>

            <Part id="keep" n={8} title="How long we keep it">
              <p>
                An agent&rsquo;s sign-in ends the morning after polling day. We keep election
                records for as long as the count, any legal challenge to the election, and the
                law need them. After that, we delete contact details or remove anything that
                links them to you.
              </p>
              <p>
                Results and the photographs behind them are evidence. They are held in a record
                built so that nothing can be quietly changed or removed afterwards. That is what
                makes the count worth trusting, but it also means we cannot always erase them.
                Where we cannot, we remove your contact details and restrict who can see the rest.
              </p>
            </Part>

            <Part id="rights" n={9} title="Your rights">
              <p>Under the Nigeria Data Protection Act 2023, you can ask us to:</p>
              <ul className="list">
                <li>tell you what we hold about you and give you a copy;</li>
                <li>correct anything that is wrong;</li>
                <li>delete your information, or stop using it;</li>
                <li>give your information to you in a form you can take elsewhere;</li>
                <li>withdraw an agreement you gave, without affecting what was done before.</li>
              </ul>
              <p>
                We will reply within 30 days. If you are unhappy with how we handle your
                information, you can complain to the{" "}
                <ExternalLink href="https://ndpc.gov.ng">Nigeria Data Protection Commission</ExternalLink>.
              </p>
            </Part>

            <Part id="delete" n={10} title="Deleting your information">
              <p>To have your information deleted, including anything sent through WhatsApp:</p>
              <ol className="mt-6 space-y-px border border-[var(--hairline)] bg-[var(--hairline)]">
                {[
                  <>
                    Email{" "}
                    <a href={`mailto:${email}?subject=Delete%20my%20information`} className="link">
                      {email}
                    </a>{" "}
                    with the subject &ldquo;Delete my information&rdquo;.
                  </>,
                  "Include your name and the phone number you used with Poll360, so we can find your records.",
                  "We may ask you to confirm the request from that phone number, so nobody can delete someone else's information.",
                  "Within 30 days we will delete what we can, and tell you plainly about anything we must keep and why.",
                ].map((step, i) => (
                  <li key={i} className="flex gap-4 bg-[var(--surface)] p-5">
                    <span className="figure text-fluid-lg text-accent">{i + 1}</span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
              <p>
                To stop using WhatsApp with us, you can also simply stop messaging the number, or
                block it. Your registration will end with the election.
              </p>
            </Part>

            <Part id="cookies" n={11} title="Cookies">
              <p>
                We only use cookies that the system needs to work: to keep you signed in, to finish
                a sign-in with RUN, to remember your sign-in code on your own phone, and to remember
                which election you were looking at. Anything sensitive in them is encrypted. We use
                no advertising or tracking cookies, and nothing that follows you to other
                websites. Visiting the public website without signing in sets none at all.
              </p>
            </Part>

            <Part id="children" n={12} title="Children">
              <p>
                Poll360 is for adults working on an election. We do not knowingly collect
                information from anyone under 18. If you believe we have, tell us and we will
                delete it.
              </p>
            </Part>

            <Part id="changes" n={13} title="Changes to this policy">
              <p>
                If we change how we use your information, we will update this page and the date at
                the top. If a change matters to you, we will tell agents and staff directly before
                it takes effect.
              </p>
            </Part>

            <Part id="contact" n={14} title="Contact us" last>
              <p>Questions, requests and complaints about your information:</p>
              <p className="mt-4 text-fluid-xl text-[var(--content)]">
                <a href={`mailto:${email}`} className="link">
                  {email}
                </a>
              </p>
              <p>
                {site.poweredBy}, on behalf of {site.name}. You can also read{" "}
                <Link href="/#integrity" className="link">
                  what we will not do
                </Link>{" "}
                with the count itself.
              </p>
            </Part>
          </div>
        </div>
      </div>

      {/* Small, page-local styles for running text, so the body reads as a
          document without adding a prose plugin to the whole site. */}
      <style>{`
        .policy-part p { margin-top: 1.1rem; }
        .policy-part p:first-of-type { margin-top: 0; }
        .policy-part strong { color: var(--content); font-weight: 600; }
        .policy-part .list { margin-top: 1.1rem; display: grid; gap: 0.7rem; }
        .policy-part .list > li { position: relative; padding-left: 1.4rem; }
        .policy-part .list > li::before {
          content: ""; position: absolute; left: 0; top: 0.72em;
          width: 0.5rem; height: 2px; background: var(--color-red-500, currentColor);
        }
        .policy-part .link, article .link {
          color: var(--content); text-decoration: underline;
          text-decoration-thickness: 1px; text-underline-offset: 0.2em;
        }
        .policy-part .link:hover, article .link:hover { text-decoration-thickness: 2px; }
      `}</style>
    </article>
  );
}

/** One numbered part of the policy, ruled off from the next. */
function Part({ id, n, title, children, last = false }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={`policy-part scroll-mt-28 ${last ? "" : "pb-14"}`}
    >
      <div className="rule-hair" />
      <h2 id={`${id}-title`} className="mt-6 flex items-baseline gap-4 text-fluid-2xl">
        <span className="figure text-fluid-base text-accent">{String(n).padStart(2, "0")}</span>
        {title}
      </h2>
      <div className="mt-6 text-fluid-lg leading-[1.65] text-[var(--content-muted)]">
        {children}
      </div>
    </section>
  );
}

/** A two-column list of headings and explanations; stacks on a phone. */
function Dl({ rows }) {
  return (
    <dl className="mt-6 border-t border-[var(--hairline)]">
      {rows.map(([term, detail]) => (
        <div
          key={term}
          className="grid gap-1.5 border-b border-[var(--hairline)] py-5 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-8"
        >
          <dt className="font-semibold leading-snug text-[var(--content)]">{term}</dt>
          <dd className="text-[1rem] leading-relaxed">{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

function ExternalLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="link">
      {children}
    </a>
  );
}
