import { LEGAL } from "./facts";
import { LegalPage, Mail } from "./LegalPage";

/**
 * The privacy policy for the hosted service at infill.build and this website. It describes what the app actually does
 * today: keep it in step with the code (sign-in providers, cookies, analytics, export links) and with LEGAL.
 */
export function Privacy() {
    return (
        <LegalPage
            title="Privacy policy"
            intro={
                <>
                    This policy explains what Infill collects when you use infill.build, why, and what you can do about it. Infill is operated by{" "}
                    {LEGAL.company} (“Infill”, “we”, “us”).
                </>
            }
        >
            <h2>What this policy covers</h2>
            <p>
                It covers the website and the hosted app at infill.build, including the MCP server your coding agent connects to. It doesn't cover copies of
                Infill that someone else runs: Infill is open source, and if you or your company host it yourselves, whoever runs that copy is responsible for
                the data in it. A self-hosted copy sends nothing to us.
            </p>

            <h2>What we collect</h2>
            <h3>Your account</h3>
            <p>
                Your name, email address and password, which we store only as a secure hash. If you sign in with GitHub or Google, we receive your name and
                email address from them, and we don't get your password for those services.
            </p>
            <h3>Your projects</h3>
            <p>
                Everything you or your agent create in Infill: model files, every saved version, renders, exports, printer profiles, and links you make to parts
                of a model. We store this so we can build, show and export your projects for you.
            </p>
            <h3>What your agent does</h3>
            <p>
                When you connect a coding agent, it signs in as you, and we keep a record of the tools it calls on each project and what they did, so it can
                catch up on what changed and you can see what it did. We don't see your conversation with your agent, only the calls it makes to Infill. We also
                store the sign-in tokens your agent uses.
            </p>
            <h3>Technical data</h3>
            <p>
                Like most websites, our servers log requests: your IP address, browser, the page or API called, and when. We use these logs to keep the service
                running and secure.
            </p>
            <h3>Visits to our website</h3>
            <p>
                We count visits to the public pages of infill.build with Umami, an analytics tool we run on our own servers. It records the page and its title,
                the site you came from, your browser, operating system, device type, screen size and language, and your approximate location, worked out from
                your IP address. It sets no cookies, doesn't keep your IP address in its records, isn't linked to your account, and doesn't run in the app.
            </p>

            <h2>What we don't do</h2>
            <ul>
                <li>We don't sell your personal information or share it for advertising.</li>
                <li>We don't use advertising trackers, or analytics in the app.</li>
                <li>We don't sell your designs or publish your private projects.</li>
                <li>
                    Running Infill doesn't involve sending your designs to AI providers. Your coding agent reads and writes your projects through our MCP
                    server; what your agent does with them is covered by your agreement with its provider.
                </li>
            </ul>

            <h2>Cookies and storage in your browser</h2>
            <p>
                We set one cookie when you sign in, to keep you signed in. The app also stores a few interface preferences in your browser, such as whether
                panels are open. Neither is used for tracking, and our website analytics use no cookies.
            </p>

            <h2>How we use your information</h2>
            <ul>
                <li>To run Infill: sign you in, build, render and export your projects, and connect your agent.</li>
                <li>To keep it secure, prevent abuse, and fix problems.</li>
                <li>
                    To improve and develop Infill, including training and improving AI models, using your projects and the record of what your agent does. This
                    is part of using Infill and can't be turned off; see our <a href="/terms">terms</a>. If you don't want your designs used this way, you can
                    run Infill yourself: it's open source, and a copy you host sends nothing to us.
                </li>
                <li>To contact you about your account or important changes to the service.</li>
                <li>To meet legal obligations.</li>
            </ul>

            <h2>Who we share it with</h2>
            <ul>
                <li>The companies that host our servers and store our backups, only so they can provide that service to us.</li>
                <li>E2B, whose isolated sandboxes run your model code and hold your model files, to build and export your projects.</li>
                <li>Cloudflare, which sits in front of infill.build and passes along everything sent to and from it, to deliver and protect the service.</li>
                <li>Companies that help us train or run AI models, only to do that work for us and not for their own purposes.</li>
                <li>GitHub or Google, if you choose to sign in with them.</li>
                <li>The coding agent you connect, which reads and changes your projects because you asked it to.</li>
                <li>Anyone you give an export link to. Export links contain a random token, need no sign-in, and stop working after 24 hours.</li>
                <li>Authorities, when the law requires it, and a buyer or successor if Infill or its operator is ever sold or reorganized.</li>
            </ul>

            <h2>How long we keep it</h2>
            <p>
                We keep your account and projects until you delete them or ask us to. Server logs are kept for a limited time and then deleted. We delete a
                project's sandbox when you delete the project, and otherwise within about a week of its last use. Backups can hold deleted data for a short
                while longer before they're replaced. Deleting your data doesn't undo improvements or AI models we've already built with it.
            </p>

            <h2>Your choices and rights</h2>
            <p>
                You can export your designs from the app at any time. To get a copy of your data, correct it, or delete your account and everything in it, email{" "}
                <Mail to={LEGAL.privacyEmail} /> from the address on your account. Depending on where you live, for example in California, the EU or the UK, you
                may have further rights, such as to object to how we process your data or to complain to a data protection authority. We'll answer within 30
                days.
            </p>

            <h2>Do Not Track</h2>
            <p>Since we don't track you across sites, there's nothing for a Do Not Track signal to switch off.</p>

            <h2>Children</h2>
            <p>Infill isn't meant for children under 13, and we don't knowingly collect their information. If you think a child has signed up, tell us.</p>

            <h2>Where your data is</h2>
            <p>Infill is run from the United States, and your data is stored there.</p>

            <h2>Security</h2>
            <p>
                We protect your data with encryption in transit, hashed passwords and limited access. No service is perfectly secure; if something goes wrong
                that affects your data, we'll tell you.
            </p>

            <h2>Changes</h2>
            <p>
                If we change this policy, we'll update the date at the top. If a change matters, for example new kinds of data or new places we send it, we'll
                tell signed-in users before it takes effect.
            </p>

            <h2>Contact</h2>
            <p>
                Questions about privacy: <Mail to={LEGAL.privacyEmail} />. See also our <a href="/terms">terms of service</a>.
            </p>
        </LegalPage>
    );
}
