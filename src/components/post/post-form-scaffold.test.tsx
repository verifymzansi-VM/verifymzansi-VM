import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Check } from "lucide-react";
import { PostDraftResumePrompt, PostFormFooter, PostFormScaffold } from "./post-form-scaffold";

describe("PostFormFooter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps Back disabled while the post uploads", () => {
    render(<PostFormFooter currentStep={2} totalSteps={3} onBack={vi.fn()} isSubmitting />);
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("does not submit the form while advancing into the final step", () => {
    const handleSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());

    function FooterHarness() {
      const [step, setStep] = useState(1);

      return (
        <form noValidate onSubmit={handleSubmit}>
          <PostFormFooter
            currentStep={step}
            totalSteps={3}
            onBack={() => setStep((current) => Math.max(current - 1, 0))}
            onNext={() => setStep((current) => Math.min(current + 1, 2))}
          />
        </form>
      );
    }

    const { container } = render(<FooterHarness />);

    const nextButton = screen.getByRole("button", { name: "Next" });
    expect(nextButton).toHaveAttribute("type", "button");
    expect(container.querySelectorAll('button[type="submit"]')).toHaveLength(0);

    fireEvent.click(nextButton);

    expect(handleSubmit).not.toHaveBeenCalled();

    const submitButton = screen.getByRole("button", { name: /Submit for review/i });
    expect(submitButton).toHaveAttribute("type", "submit");
    expect(submitButton).not.toBe(nextButton);
    expect(container.querySelectorAll('button[type="submit"]')).toHaveLength(1);
  });

  it("submits only from the final-step action", () => {
    const handleSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());

    render(
      <form noValidate onSubmit={handleSubmit}>
        <PostFormFooter currentStep={2} totalSteps={3} />
      </form>
    );

    const submitButton = screen.getByRole("button", { name: /Submit for review/i });
    expect(submitButton).toHaveAttribute("type", "submit");

    fireEvent.click(submitButton);

    expect(handleSubmit).toHaveBeenCalledTimes(1);
  });

  it("shows an accessible loading state while submitting", () => {
    const { container } = render(
      <form noValidate>
        <PostFormFooter
          currentStep={2}
          totalSteps={3}
          isSubmitting
          submittingLabel="Uploading media..."
        />
      </form>
    );

    const submitButton = screen.getByRole("button", { name: /Uploading media/i });

    expect(submitButton).toBeDisabled();
    expect(submitButton).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector("svg")).toBeInTheDocument();
  });
});

describe("PostFormScaffold", () => {
  const steps = [
    { label: "Details", description: "What it is", icon: Check },
    { label: "Review", description: "Check and submit", icon: Check },
  ];

  it("shows one line under the title and no step guide", () => {
    render(
      <PostFormScaffold
        title="Sell an item"
        description="Required fields are marked."
        breadcrumbs={[]}
        badgeLabel="Mzansi Market"
        steps={steps}
        currentStep={0}
      >
        <p>fields</p>
      </PostFormScaffold>
    );
    expect(screen.getByText("Required fields are marked.")).toBeInTheDocument();
    expect(screen.queryByText(/Quick guide/)).toBeNull();
    expect(screen.queryByText(/Complete fields marked Required/)).toBeNull();
    expect(screen.queryByText(/Nothing goes live/)).toBeNull();
  });

  it("says nothing goes live before review on the review step, not in the bottom bar", () => {
    render(
      <PostFormScaffold
        title="Sell an item"
        description="Required fields are marked."
        breadcrumbs={[]}
        badgeLabel="Mzansi Market"
        steps={steps}
        currentStep={1}
        footer={<PostFormFooter currentStep={1} totalSteps={2} />}
      >
        <p>fields</p>
      </PostFormScaffold>
    );
    const line = screen.getByText("Nothing goes live until our team has reviewed it.");
    expect(line.closest("[data-post-action-bar]")).toBeNull();
  });
});

describe("PostDraftResumePrompt", () => {
  it("keeps the form closed until the draft question is answered", () => {
    const form = (waiting: boolean) => (
      <PostFormScaffold
        title="Post an item"
        description="Required fields are marked."
        breadcrumbs={[]}
        badgeLabel="Mzansi Market"
        steps={[{ label: "Details", description: "About it", icon: Check }]}
        currentStep={0}
        notice={<button type="button">Continue</button>}
        waitingForDraft={waiting}
      >
        <input aria-label="Title" />
      </PostFormScaffold>
    );
    const { rerender } = render(form(true));
    const body = screen.getByTestId("post-form-body");
    expect(body).toHaveAttribute("inert");
    expect(body).toContainElement(screen.getByLabelText("Title"));
    expect(body).not.toContainElement(screen.getByText("Continue"));
    rerender(form(false));
    expect(body).not.toHaveAttribute("inert");
  });

  it("names the draft and its date, and offers Continue and Start fresh", () => {
    const onContinue = vi.fn();
    const onStartFresh = vi.fn();
    render(
      <PostDraftResumePrompt
        offer={{ savedAt: "2026-12-14T10:30:00Z", title: "Toyota Corolla", apply: vi.fn() }}
        onContinue={onContinue}
        onStartFresh={onStartFresh}
      />
    );
    expect(
      screen.getByRole("heading", { name: /^Continue draft from 14 December 2026 at \d\d:\d\d\?$/ })
    ).toBeInTheDocument();
    expect(screen.getByText(/"Toyota Corolla" is saved on this device/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Start fresh" }));
    expect(onStartFresh).toHaveBeenCalledTimes(1);
  });
});
