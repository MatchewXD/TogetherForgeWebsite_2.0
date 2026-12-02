import { Link } from 'react-router-dom';
import FaqAccordion from '../components/ui/FaqAccordion';
import { DISCORD_URL, X_URL } from '../constants/communityLinks';

const linkClass = 'text-neon-cyan hover:underline';

const FAQ = () => {
  const faqs = [
    {
      q: 'What is Together Forge?',
      a: 'Together Forge is a community-first independent game studio. We build games in public with clear credit, open task boards, and full financial transparency. The goal is to make games that put players and the people who create them first.',
    },
    {
      q: 'Is Together Forge real? Who runs it?',
      a: (
        <>
          Yes. Together Forge is a registered company, Together Forge LLC,
          based in Washington State, USA. It was founded by Matthew Seagren,
          who runs the studio day to day. The money side is public on the{' '}
          <Link to="/transparency" className={linkClass}>
            Transparency
          </Link>{' '}
          page, so you can check our claims yourself.
        </>
      ),
    },
    {
      q: 'Is it free to join? Do I need experience?',
      a: 'Yes, everything is free. Make an account and you can share ideas, vote, answer polls and claim open tasks without paying anything. Please only claim tasks you have the skills to finish: every task says what "done" looks like, so check it before you claim. An Education and Apprenticeship program to help people build those skills is planned for after the first Mid Game release.',
    },
    {
      q: 'How can I contribute?',
      a: (
        <>
          <p>You can:</p>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            <li>Submit game ideas</li>
            <li>Claim and complete open tasks on project boards</li>
            <li>
              Offer skills (development, art, audio, writing, moderation,
              content creation, etc.)
            </li>
            <li>Support the studio financially</li>
            <li>Share work in the Community Showcase</li>
          </ul>
        </>
      ),
    },
    {
      q: 'Do contributors get paid?',
      a: (
        <>
          <p>
            Contributing to Together Forge is volunteer work, and credit is at
            its heart. Everything you do is recorded: tasks you complete, ideas
            you share, playtests, Showcase posts and more. It&apos;s all
            visible on your profile, so anyone can see what you helped build.
          </p>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            <li>
              <strong>Game credits:</strong> your contributions are tracked for
              each game, and when it releases, your name goes in its credits.
            </li>
            <li>
              <strong>Badges and icons:</strong> your Together Forge account
              earns badges and icons that show you helped build the Forge.
            </li>
          </ul>
          <p className="mt-2">
            As the studio grows, it plans to hire paid staff to work alongside
            the community.
          </p>
        </>
      ),
    },
    {
      q: 'Who owns what I contribute?',
      a: (
        <>
          You do. You keep ownership of everything you make and submit, whether
          that&apos;s code, art, audio, writing or ideas. By submitting work to
          a project, you give Together Forge LLC permission to use it in the
          game, ship and sell it, use it in marketing, and credit you. That
          permission isn&apos;t exclusive, so you can still use your own work
          elsewhere, like in your portfolio. The full details are in section 4
          of our{' '}
          <Link to="/terms" className={linkClass}>
            Terms
          </Link>
          .
        </>
      ),
    },
    {
      q: 'What is the Early / Mid / Late system?',
      a: (
        <>
          <p>
            Together Forge grows in three phases, and each one has to be earned.
          </p>
          <p className="mt-2">
            <strong>Early (now):</strong> we build our development system
            around the community by making at least three small, high-quality
            co-op games (starting with Tether). The goal is to refine the system
            and build the income to hire staff.
          </p>
          <p className="mt-2">
            <strong>Mid:</strong> we test that system at a bigger scale with
            large multiplayer games on the scale of Halo. We hire staff as the
            studio can afford it, and the community tests experimental mechanics
            and votes on what makes it into the games.
          </p>
          <p className="mt-2">
            <strong>Late:</strong> a new kind of MMORPG, not a World of Warcraft
            clone. Massive wars where huge numbers of players unite against a
            greater evil, plus city building, shared farming and alliances with
            non-player factions.
          </p>
          <p className="mt-2">
            We move to the next phase only when the system runs smoothly and the
            money is there. Only Early has open task boards right now.
          </p>
        </>
      ),
    },
    {
      q: 'When can I play something, and where?',
      a: (
        <>
          Our first game is Tether, and it&apos;s in development now. It will
          release on Steam; the release date hasn&apos;t been set yet. You can
          follow its progress, or help build it, on its{' '}
          <Link to="/projects/tether/board" className={linkClass}>
            public task board
          </Link>
          .
        </>
      ),
    },
    {
      q: 'Will Together Forge games support mods?',
      a: "That's the plan. We believe modders make games better, so wherever we can, we want every Together Forge game to be built for modding from the start, not fighting it. Our goal is an official mod system designed so that game updates break mods as rarely as possible, with tools to help modders update when changes are needed. Exactly how it works will be shaped with the community.",
    },
    {
      q: 'Is Together Forge a non-profit?',
      a: 'No. We are a for-profit, community-supported independent studio. Support is business revenue, not a charitable donation. Contributions are not tax-deductible. Profits are reinvested into the studio and the games.',
    },
    {
      q: 'How is money used, and can I see it?',
      a: (
        <>
          <p>
            Studio support pays for the games, tools, hosting and running the
            studio, with a portion set aside for taxes and legal obligations.
            Donations never go to the founder as personal income, now or ever.
            Together Forge takes no outside investors, so no shareholders decide
            what we build. You can check all of it yourself: financial
            summaries, reinvestment reports and the decision log are public on
            the{' '}
            <Link to="/transparency" className={linkClass}>
              Transparency
            </Link>{' '}
            page. Donors stay private unless they choose public credit.
          </p>
          <p className="mt-2">
            <strong>The founder&apos;s pay:</strong> Matthew Seagren takes no
            salary from the studio yet. Once the studio earns enough profit from
            its games to hire him, he will take a salary from that profit so he
            can work on Together Forge full time. Until then, any personal
            support for him goes through the separate{' '}
            <Link to="/support-runway" className={linkClass}>
              Founder Runway
            </Link>
            , kept apart from studio funds. His salary, when it starts, will be
            shown on the Transparency page like everything else.
          </p>
        </>
      ),
    },
    {
      q: 'Can I get a refund?',
      a: (
        <>
          Support payments are not refunded once they succeed, since
          they&apos;re business revenue that goes straight into the studio. The
          exceptions: if you were charged twice, or paid and the payment never
          showed up on your account, we fix it. Subscriptions can be cancelled
          anytime from your account&apos;s billing page; cancelling stops
          future bills, but the current period isn&apos;t refunded. AI Tokens
          aren&apos;t refunded once they&apos;re added to your account. If
          something went wrong with a payment,{' '}
          <Link to="/contact" className={linkClass}>
            contact us
          </Link>
          . Full details are on the{' '}
          <Link to="/payments-and-refunds" className={linkClass}>
            Payments and Refunds
          </Link>{' '}
          page.
        </>
      ),
    },
    {
      q: 'Will I get credit for my work?',
      a: 'Yes. All meaningful contributions (tasks, ideas, Showcase posts, and opt-in support) are publicly credited. We treat credit as a core part of the system, not an afterthought.',
    },
    {
      q: 'How do I submit a game idea?',
      a: (
        <>
          Go to the{' '}
          <Link to="/ideas" className={linkClass}>
            Ideas
          </Link>{' '}
          page and use the submission form. Ideas are public. The community can
          discuss them, and strong ones can be adopted into official projects.
        </>
      ),
    },
    {
      q: 'What are Forge Marks?',
      a: 'Forge Marks are used to place awards on Idea posts and Showcase posts. Right now they can only be obtained through donations. We are considering also awarding them for completed claims in the future.',
    },
    {
      q: 'Why does Together Forge exist?',
      a: (
        <>
          Game companies have repeatedly put shareholders and executives ahead
          of players and the people who make the games. Together Forge is an
          attempt to build something different: open, fair, and driven by the
          people who actually care.
          <span className="block mt-2">
            You can read the full reasoning here:{' '}
            <Link to="/founders-thoughts" className={linkClass}>
              Founders Thoughts
            </Link>
          </span>
        </>
      ),
    },
    {
      q: 'Is there a Discord?',
      a: (
        <>
          Yes. The Discord is the main place for real-time discussion,
          coordination, and community.{' '}
          <a
            href={DISCORD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            Discord
          </a>
          . Updates also go out on{' '}
          <a
            href={X_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            X @TogetherForge
          </a>
          .
        </>
      ),
    },
    {
      q: 'How is moderation handled?',
      a: (
        <>
          Moderation follows the published{' '}
          <Link to="/guidelines" className={linkClass}>
            Community Guidelines
          </Link>
          . Decisions are based on observable conduct, not private preference.
          The guidelines are public so everyone can see the same rules.
        </>
      ),
    },
  ];

  return (
    <div className="pt-20 min-h-screen bg-cyber-bg text-text-primary">
      <div className="border-b border-cyber-border bg-cyber-surface/80 py-12 md:py-16">
        <div className="container-custom">
          <div>
            <h1 className="section-header dashboard-page-title !mb-0 !text-3xl sm:!text-5xl !font-bold !tracking-tight !normal-case">
              Frequently Asked Questions
            </h1>
          </div>
        </div>
      </div>

      <div className="container-custom py-12 max-w-5xl">
        <FaqAccordion items={faqs} columns={2} />

        <div className="mt-12 text-center text-text-muted text-sm">
          Have more questions?{' '}
          <Link to="/get-involved" className="text-neon-cyan underline underline-offset-2">
            Get Involved
          </Link>{' '}
          or{' '}
          <Link to="/contact" className="text-neon-cyan underline underline-offset-2">
            contact us
          </Link>
          .
        </div>
      </div>
    </div>
  );
};

export default FAQ;
