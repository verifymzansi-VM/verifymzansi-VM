import { PostFormSkeleton } from "@/components/post/post-form-skeleton";

export default function PostLoading() {
  return (
    <div className="container-page py-6">
      <PostFormSkeleton />
    </div>
  );
}
