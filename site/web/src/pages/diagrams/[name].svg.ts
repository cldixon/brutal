import { diagrams } from "../../diagrams";

export const getStaticPaths = () =>
  diagrams.map(({ name, svg }) => ({ params: { name }, props: { svg } }));

export const GET = ({ props }: { props: { svg: string } }) =>
  new Response(props.svg, { headers: { "Content-Type": "image/svg+xml" } });
