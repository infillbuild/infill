// Asks outside contributors to sign CLA.md and records who signed on the cla-signatures branch. Run by
// .github/workflows/cla.yml with write access to the repository, so it only talks to the API: it never checks out or runs
// a pull request's code.

const SENTENCE = "I have read the CLA and I agree to it.";
const BRANCH = "cla-signatures";
const FILE = "signatures.json";
const MARKER = "<!-- cla -->";
/** Authors of these associations are on the team and don't sign. Private organization members show up as CONTRIBUTOR. */
const TEAM = ["OWNER", "MEMBER", "COLLABORATOR"];

/** The comment text people actually type: quote marker, case, spacing and a final period don't matter. */
function normalize(text) {
    return text.trim().replace(/^>\s*/, "").replace(/\s+/g, " ").replace(/\.$/, "").toLowerCase();
}

module.exports = async function cla({ github, context, core }) {
    const { owner, repo } = context.repo;

    if (context.eventName === "issue_comment") {
        const { comment, issue } = context.payload;
        if (normalize(comment.body) !== normalize(SENTENCE)) return;
        await sign({ id: comment.user.id, login: comment.user.login, signed_at: comment.created_at, comment: comment.html_url, pull_request: issue.number });
        await recheck(issue.number);
        return;
    }
    await check(context.payload.pull_request);

    /** Comments and fails while someone in the pull request still has to sign. */
    async function check(pr) {
        const { unsigned, unlinked } = await whoMustSign(pr);
        await report(pr, unsigned, unlinked);
        if (unsigned.length > 0 || unlinked.length > 0) {
            core.setFailed(`Still to sign the CLA: ${[...unsigned.map((login) => `@${login}`), ...unlinked].join(", ")}`);
        }
    }

    /** Everyone with a commit in the pull request, plus its author, who isn't a collaborator, a bot or already signed. */
    async function whoMustSign(pr) {
        const { signatures } = await readSignatures();
        const people = new Map([[pr.user.id, pr.user]]);
        const unlinked = new Set();
        const commits = await github.paginate(github.rest.pulls.listCommits, { owner, repo, pull_number: pr.number, per_page: 100 });
        for (const commit of commits) {
            if (commit.author) people.set(commit.author.id, commit.author);
            else unlinked.add(`${commit.commit.author.name} <${commit.commit.author.email}>`);
        }
        // Only people who can write to the repository can open a pull request from one of its own branches; everyone else
        // comes from a fork. Commits by others in such a pull request still need their own check.
        const onTeam = pr.head.repo?.full_name === pr.base.repo.full_name || TEAM.includes(pr.author_association);
        const signed = new Set(signatures.map((signature) => signature.id));
        const unsigned = [];
        for (const person of people.values()) {
            if (person.type === "Bot" || signed.has(person.id)) continue;
            if (person.id === pr.user.id && onTeam) continue;
            if (await isCollaborator(person.login)) continue;
            unsigned.push(person.login);
        }
        return { unsigned, unlinked: [...unlinked] };
    }

    /** Only finds people added to the repository directly: the workflow's token can't see organization membership, so
     * the pull request's author is recognized from where the pull request comes from instead. */
    async function isCollaborator(login) {
        try {
            await github.rest.repos.checkCollaborator({ owner, repo, username: login });
            return true;
        } catch (error) {
            if (error.status === 404) return false;
            throw error;
        }
    }

    /** One comment per pull request while someone still has to sign, updated as people sign. Once nobody has to, the
     * comment goes away and the green check says the rest. */
    async function report(pr, unsigned, unlinked) {
        const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 });
        const existing = comments.find((comment) => comment.body?.includes(MARKER));
        let body;
        if (unsigned.length === 0 && unlinked.length === 0) {
            if (existing) await github.rest.issues.deleteComment({ owner, repo, comment_id: existing.id });
            return;
        } else {
            const link = `https://github.com/${owner}/${repo}/blob/${pr.base.repo.default_branch}/CLA.md`;
            body = [
                MARKER,
                `Thanks for your pull request! Before it can be merged, everyone who wrote a commit in it needs to sign our [Contributor License Agreement](${link}). You keep the copyright to your work.`,
                "",
                "To sign, reply to this pull request with this sentence:",
                "",
                `> ${SENTENCE}`,
                "",
                ...(unsigned.length > 0 ? [`Still to sign: ${unsigned.map((login) => `@${login}`).join(", ")}`] : []),
                ...(unlinked.length > 0
                    ? [
                          `Commits by ${unlinked.join(", ")} aren't linked to a GitHub account. Add that email address to your GitHub account, or commit with an address that's already on it, and push again.`,
                      ]
                    : []),
            ].join("\n");
        }
        if (existing?.body === body) return;
        if (existing) await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
        else await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body });
    }

    /** The signatures and the blob they came from; an empty list when the branch or file doesn't exist yet. */
    async function readSignatures() {
        try {
            const { data } = await github.rest.repos.getContent({ owner, repo, path: FILE, ref: BRANCH });
            return { signatures: JSON.parse(Buffer.from(data.content, "base64").toString("utf8")), sha: data.sha };
        } catch (error) {
            if (error.status === 404) return { signatures: [], sha: undefined };
            throw error;
        }
    }

    /** Adds a signature, retrying when another run wrote the file in between. */
    async function sign(signature) {
        for (let attempt = 1; ; attempt++) {
            const { signatures, sha } = await readSignatures();
            if (signatures.some((existing) => existing.id === signature.id)) return;
            const content = `${JSON.stringify([...signatures, signature], null, 4)}\n`;
            const message = `CLA signed by @${signature.login}`;
            try {
                if (sha || (await branchExists())) {
                    await github.rest.repos.createOrUpdateFileContents({
                        owner,
                        repo,
                        path: FILE,
                        branch: BRANCH,
                        sha,
                        message,
                        content: Buffer.from(content).toString("base64"),
                    });
                } else {
                    // A branch with no history of its own, so signatures never mix with the code.
                    const tree = await github.rest.git.createTree({ owner, repo, tree: [{ path: FILE, mode: "100644", type: "blob", content }] });
                    const commit = await github.rest.git.createCommit({ owner, repo, message, tree: tree.data.sha, parents: [] });
                    await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${BRANCH}`, sha: commit.data.sha });
                }
                core.info(message);
                return;
            } catch (error) {
                if (attempt >= 3 || ![409, 422].includes(error.status)) throw error;
            }
        }
    }

    async function branchExists() {
        try {
            await github.rest.repos.getBranch({ owner, repo, branch: BRANCH });
            return true;
        } catch (error) {
            if (error.status === 404) return false;
            throw error;
        }
    }

    /** Reruns the pull request's latest check, so it turns green and the comment updates. A check still running may have
     * read the signatures before this one was added, so it's waited for (up to a minute) and rerun too. */
    async function recheck(number, wait = 6000) {
        const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: number });
        for (let attempt = 1; attempt <= 10; attempt++) {
            const { data } = await github.rest.actions.listWorkflowRuns({
                owner,
                repo,
                workflow_id: "cla.yml",
                event: "pull_request_target",
                head_sha: pr.head.sha,
                per_page: 1,
            });
            const run = data.workflow_runs[0];
            if (!run) return;
            if (run.status === "completed") {
                await github.rest.actions.reRunWorkflow({ owner, repo, run_id: run.id });
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, wait));
        }
        core.warning("The CLA check was still running after a minute; push again or close and reopen the pull request to recheck.");
    }
};
