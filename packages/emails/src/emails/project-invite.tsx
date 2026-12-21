/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type ProjectInviteProps = EmailProps & {
    /** The address the project is shared with, where this goes. */
    email: string;
    /** The owner's name. */
    from: string;
    project: string;
    /** The project in the editor. */
    url: string;
    /** Shared to edit, not only to view. */
    canEdit?: boolean;
};

export const projectInviteSubject = ({ from, project }: ProjectInviteProps) => `${from} shared “${project}” with you on Infill`;

/**
 * Someone shared a project with this address. It says the same whether the address has an account or not (the owner
 * mustn't learn who uses Infill), so it tells both how to get in: sign in, or create an account, with this address.
 */
export default function ProjectInvite({ baseUrl, email, from, project, url, canEdit = false }: ProjectInviteProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview={
                canEdit ? `Work on ${project} together: the model, its code and its versions.` : `See ${project}: the model and its versions, ready to print.`
            }
            label="Shared project"
            reason={`You got this email because ${from} shared a project on Infill with ${email}.`}
        >
            <Eyebrow>Shared with you</Eyebrow>
            <Title>
                {from} shared “{project}” with you
            </Title>
            <Paragraph>
                Infill is where people design their own 3D prints with an agent. Open the project to turn the model around, look through its versions, and
                download the files to print it.{" "}
                {canEdit
                    ? `You can change it too, as ${from} does: in the editor, or through your own agent.`
                    : "You can view it, and follow along as it changes."}
            </Paragraph>
            <Action href={url}>Open {project}</Action>
            <Paragraph className="text-[13px] leading-[20px]">
                Sign in as <span className="font-medium text-foreground">{email}</span>, with a password or with Google or GitHub. No account yet? Create one
                with this address, and the project is there when you get in.
            </Paragraph>
            <Fallback href={url} />
        </Layout>
    );
}

ProjectInvite.PreviewProps = {
    baseUrl: "https://infill.build",
    email: "sam@example.com",
    from: "Alex",
    project: "Phone stand",
    url: "https://infill.build/p/0193b2c4-1f2e-7a3b-9c4d-5e6f7a8b9c0d",
    canEdit: true,
} satisfies ProjectInviteProps;
