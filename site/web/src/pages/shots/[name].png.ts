import { shots } from "../../shots";

export const getStaticPaths = () =>
  shots.map(({ name, png }) => ({ params: { name }, props: { png } }));

export const GET = ({ props }: { props: { png: Buffer<ArrayBuffer> } }) =>
  new Response(props.png, { headers: { "Content-Type": "image/png" } });
