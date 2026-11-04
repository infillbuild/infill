import { Link } from "@tanstack/react-router";
import { LEGAL } from "@/features/site/legal/facts";
import { LegalPage, Mail } from "@/features/site/legal/LegalPage";

/** The terms of service for the hosted service at infill.build. Keep in step with the privacy policy and LEGAL. */
export function Terms() {
    return (
        <LegalPage
            title="Terms of service"
            intro={
                <>
                    These terms are an agreement between you and {LEGAL.company}, a {LEGAL.state} limited liability company (“Infill”, “we”, “us”), for using
                    Infill at infill.build. By creating an account or using Infill, you agree to them.
                </>
            }
        >
            <h2>The service</h2>
            <p>
                Infill lets your coding agent design parts for 3D printing, shows every version in your browser where you can adjust it, and exports it for your
                slicer. These terms cover the hosted service at infill.build. Infill's source code is published separately under the GNU Affero General Public
                License; that license, not these terms, governs the code itself, including copies you run yourself.
            </p>

            <h2>Your account</h2>
            <ul>
                <li>
                    You must be at least 13 to use Infill. If you're under the age of majority where you live, you need a parent's or guardian's permission.
                </li>
                <li>Give us accurate information, keep your password safe, and tell us if someone else gets into your account.</li>
                <li>You're responsible for what happens in your account, including what a coding agent you connect does there.</li>
            </ul>

            <h2>Your designs</h2>
            <p>
                As between you and us, you own what you make in Infill, to the extent it can be owned. You give us permission to store, process, render and
                export it to run Infill for you. You're responsible for having the rights to anything you upload or ask your agent to create.
            </p>
            <p>
                You also give us permission to use your designs and the record of what you and your agent do in Infill to operate, improve and develop Infill,
                including to train and improve AI models. This permission is worldwide, royalty-free and continues after you delete your designs or account for
                anything we've already built with them, such as trained models; otherwise it ends when you delete them, apart from copies in backups until
                they're replaced. We won't sell your private designs or publish them. If you don't want your designs used this way, you can run Infill yourself:
                it's open source, and a copy you host sends nothing to us.
            </p>

            <h2>Printed parts</h2>
            <p>
                Infill helps you design parts and checks things like wall thickness, overhangs and fits for your printer. Those checks are aids, not guarantees.
                Whether a part fits, holds or is safe depends on many things Infill can't see, such as your printer, material and settings, and how the part is
                used. Check your parts before relying on them, and don't use Infill for parts whose failure could hurt someone, such as safety equipment,
                medical devices or anything that carries a person's weight.
            </p>

            <h2>Coding agents</h2>
            <p>
                Infill works with coding agents that you choose and connect, such as Claude Code or Codex. They're provided by other companies under their own
                terms, and we're not responsible for what they do. An agent can make mistakes: review its changes before you print.
            </p>

            <h2>Acceptable use</h2>
            <p>Don't use Infill to:</p>
            <ul>
                <li>break the law or infringe anyone's rights, including copyrights, patents and trademarks;</li>
                <li>design firearms, firearm parts or other weapons;</li>
                <li>attack, overload or probe the service, or get around its limits or security;</li>
                <li>access other people's accounts or data;</li>
                <li>resell or offer the hosted service to others without our permission.</li>
            </ul>
            <p>We may remove content or suspend accounts that break these rules.</p>

            <h2>Copyright complaints</h2>
            <p>
                If you believe something stored in Infill infringes your copyright, email <Mail to={LEGAL.legalEmail} /> with a description of the work, where
                it is in Infill, your contact details, and a statement that you believe in good faith the use isn't authorized. We'll respond promptly and may
                remove the material.
            </p>
            <p>
                If we remove something of yours, we'll tell you, and you can send a counter-notice to the same address if you believe it was removed by mistake.
                We close the accounts of people who repeatedly infringe others' copyrights.
            </p>

            <h2>Our name and logo</h2>
            <p>
                The open source license covers Infill's code, not its name or logo. Please don't use them in a way that suggests your project or service is
                Infill or is endorsed by us.
            </p>

            <h2>Price</h2>
            <p>
                Infill is in early testing and free to use for a limited time. We reserve the right to charge for Infill in the future, for example through paid
                plans or limits on free use. We'll tell you before any charges or new limits apply, and you won't be charged without agreeing to it.
            </p>

            <h2>Changes and ending</h2>
            <p>
                We're improving Infill all the time and may change or remove features. You can stop using Infill at any time and ask us to delete your account.
                We may suspend or close an account that breaks these terms, and we'll tell you why unless the law or security prevents it. If we ever shut
                Infill down, we'll give you notice and time to export your designs.
            </p>

            <h2>Disclaimer</h2>
            <p className="caps">
                Infill is provided “as is” and “as available”, without warranties of any kind, express or implied, including fitness for a particular purpose,
                merchantability and non-infringement. We don't warrant that Infill, its checks or anything it produces will be accurate, error-free or suitable
                for any use.
            </p>

            <h2>Limitation of liability</h2>
            <p className="caps">
                To the extent the law allows, we're not liable for indirect, incidental, special, consequential or punitive damages, or for lost profits, data
                or goodwill, arising from Infill or parts made with it. Our total liability for any claim is limited to the greater of $100 or what you paid us
                in the 12 months before the claim.
            </p>

            <h2>Indemnity</h2>
            <p>
                If someone makes a claim against us because of your content, your use of Infill or parts made from your designs, or a breach of these terms,
                you'll cover our reasonable costs of dealing with it.
            </p>

            <h2>Law and disputes</h2>
            <p>
                These terms are governed by the laws of the State of {LEGAL.state}, without regard to its conflict of laws rules. Disputes will be decided by
                the state or federal courts located in {LEGAL.state}, and you and we agree to their jurisdiction.
            </p>

            <h2>Changes to these terms</h2>
            <p>
                We'll update the date at the top when these terms change. For important changes we'll tell signed-in users before they take effect. If you keep
                using Infill after that, the new terms apply.
            </p>

            <h2>Contact</h2>
            <p>
                Questions about these terms: <Mail to={LEGAL.legalEmail} />. How we handle your data is described in our{" "}
                <Link to="/privacy">privacy policy</Link>.
            </p>
        </LegalPage>
    );
}
