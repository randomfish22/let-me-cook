export const metadata = { title: "Privacy Policy | Let Me Cook" };

const contact = process.env.CONTACT_EMAIL ?? "contact@example.com";

/** DRAFT. Have a lawyer review this before public launch (PLAN.md 4.2). The UI builder can restyle freely. */
export default function Privacy() {
  return (
    <main>
      <h1>Privacy Policy</h1>
      <p>Last updated: draft. This page describes what Let Me Cook collects and why.</p>

      <h2>What we collect</h2>
      <ul>
        <li>Your email address, to sign you in and to stop fake accounts. If you use Google sign-in we receive your email and name from Google.</li>
        <li>What you add: your handle, bio, profile picture link, recipes you write, your ratings and rankings (Taste, Ease and Cost), your lists, and who you follow.</li>
        <li>Basic technical data such as IP address and request logs, used for security, abuse prevention and rate limiting. Logs hide emails and tokens.</li>
      </ul>

      <h2>What is public</h2>
      <p>Your profile, handle, tier, points, recipes and rankings are public by default. You can set your lists to followers only or private in your settings. We never show your email address to other people.</p>

      <h2>How we use it</h2>
      <p>To run the site: calculating scores, showing your rankings, recommending recipes, and awarding points. We do not sell your data and we do not show ads based on it.</p>

      <h2>Service providers</h2>
      <p>We use a hosting provider and database host, an email sender for sign-in links, a bot-check service at sign-up, and, when you import a recipe from a link, an AI service that reads the page text to extract the recipe. Only the page text is sent, not your account details.</p>

      <h2>Your choices</h2>
      <p>You can edit your profile, withdraw ratings, unfollow people, and ask us to delete your account and data at <a href={`mailto:${contact}`}>{contact}</a>.</p>

      <h2>Contact</h2>
      <p><a href={`mailto:${contact}`}>{contact}</a></p>
    </main>
  );
}
