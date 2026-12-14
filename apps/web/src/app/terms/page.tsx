export const metadata = { title: "Terms of Service | Let Me Cook" };

const contact = process.env.CONTACT_EMAIL ?? "contact@example.com";

/** DRAFT. Have a lawyer review this before public launch (PLAN.md 4.2). */
export default function Terms() {
  return (
    <main>
      <h1>Terms of Service</h1>
      <p>Last updated: draft. By using Let Me Cook you agree to these terms.</p>

      <h2>Your account</h2>
      <p>You need a verified email to rate, follow or publish. One person, one account. Don't create accounts to inflate ratings, follows or points. We may reverse points and remove accounts that do.</p>

      <h2>Your content</h2>
      <p>You keep ownership of recipes you write. You give us permission to display them on the site. Only post recipes you wrote yourself. Don't post other people's writing, photos or step-by-step wording as your own.</p>

      <h2>Imported recipes</h2>
      <p>When you import a recipe from a link, we keep the ingredients and basic facts, rewrite the steps in our own words, and always link back to the original site. We don't copy photos or articles. Importing doesn't make you the author, and importing earns no points. If you own a website you can verify it and import your own recipes as their author.</p>

      <h2>Ratings</h2>
      <p>A rating means you cooked the recipe. Ratings are your honest opinion. Every rating counts the same.</p>

      <h2>Copyright and takedowns</h2>
      <p>If you believe a recipe on Let Me Cook infringes your rights, report it with the Report button or email <a href={`mailto:${contact}`}>{contact}</a> with the link and what you want changed. We review reports, remove content when appropriate, and can stop importing from a site on request.</p>

      <h2>Acceptable use</h2>
      <p>No spam, harassment, or attempts to break or overload the service. We rate limit requests and may suspend accounts that abuse the site.</p>

      <h2>No guarantees</h2>
      <p>Recipes are shared by members. Check ingredients for allergies and cook food safely. The service is provided as is, and we may change or end it.</p>

      <h2>Contact</h2>
      <p><a href={`mailto:${contact}`}>{contact}</a></p>
    </main>
  );
}
