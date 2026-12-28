import { type Doc, docs, markdown } from "../../docs";

export const getStaticPaths = () =>
  docs
    .filter((d) => d.slug !== "index")
    .map((doc) => ({ params: { slug: doc.slug }, props: { doc } }));

export const GET = ({ props }: { props: { doc: Doc } }) => markdown(props.doc.markdown);
