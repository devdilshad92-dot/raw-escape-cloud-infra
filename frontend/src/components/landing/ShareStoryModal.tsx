import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { submitReviewStory } from '../../services/landingApi';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import {
  STORY_LIMITS,
  validateStory,
  type StoryDraft,
  type StoryField,
} from '../../utils/reviewSubmission';
import { CloseIcon } from '../common/Icons';

interface ShareStoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const EMPTY_DRAFT: StoryDraft = {
  authorName: '',
  tripTitle: '',
  rating: 5,
  comment: '',
  email: '',
};

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface aria-[invalid=true]:border-error';

/**
 * "Share Your Trek Story" form. Stories are moderated before they appear on the site.
 */
export function ShareStoryModal({ isOpen, onClose }: ShareStoryModalProps) {
  const [draft, setDraft] = useState<StoryDraft>(EMPTY_DRAFT);
  // Honeypot: hidden from people and assistive tech; bots tend to fill every field.
  const [website, setWebsite] = useState('');
  const [invalidField, setInvalidField] = useState<StoryField | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [thankYou, setThankYou] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setDraft(EMPTY_DRAFT);
      setWebsite('');
      setInvalidField(null);
      setError(null);
      setThankYou(null);
      window.setTimeout(() => nameRef.current?.focus(), 0);
    }
  }, [isOpen]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = validateStory(draft);
    if (problem) {
      setInvalidField(problem.field);
      setError(problem.message);
      document.getElementById(`story-${problem.field}`)?.focus();
      return;
    }
    setInvalidField(null);
    setError(null);
    setIsSubmitting(true);
    try {
      const result = await submitReviewStory({
        authorName: draft.authorName.trim(),
        tripTitle: draft.tripTitle.trim(),
        rating: draft.rating,
        comment: draft.comment.trim(),
        email: draft.email.trim() || undefined,
        website,
      });
      setThankYou(result.message);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'We could not send your story. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const describedBy = (field: StoryField) =>
    invalidField === field ? 'story-form-error' : undefined;

  return (
    <AnimatePresence>
      {isOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-page-margin">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            onClick={onClose}
            className="fixed inset-0 bg-primary/40"
            aria-hidden="true"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-story-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto bg-surface text-on-surface border border-outline-variant rounded-xl p-gutter-lg flex flex-col gap-gutter-md shadow-xl"
          >
            <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
              <h2 id="share-story-title" className="font-headline text-title-lg text-on-surface">
                Share Your Trek Story
              </h2>
              <button
                type="button"
                aria-label="Close story form"
                onClick={onClose}
                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </header>

            {thankYou ? (
              <div className="flex flex-col gap-gutter-md">
                <p role="status" className="font-body text-body-md text-success">
                  {thankYou}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="self-end min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-gutter-md">
                <p className="font-body text-body-sm text-on-surface-variant">
                  Our team reads every story before it appears on the site.
                </p>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Your Name</span>
                  <input
                    ref={nameRef}
                    id="story-authorName"
                    type="text"
                    autoComplete="name"
                    maxLength={STORY_LIMITS.name}
                    value={draft.authorName}
                    aria-invalid={invalidField === 'authorName'}
                    aria-describedby={describedBy('authorName')}
                    onChange={(e) => setDraft((p) => ({ ...p, authorName: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Trek (optional)
                  </span>
                  <input
                    type="text"
                    maxLength={STORY_LIMITS.trip}
                    value={draft.tripTitle}
                    onChange={(e) => setDraft((p) => ({ ...p, tripTitle: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
                <fieldset
                  id="story-rating"
                  tabIndex={-1}
                  aria-invalid={invalidField === 'rating'}
                  className="flex flex-col gap-1"
                >
                  <legend className="font-label text-label-sm text-on-surface-variant">
                    Rating
                  </legend>
                  <div className="flex gap-gutter-xs">
                    {[1, 2, 3, 4, 5].map((value) => (
                      <label
                        key={value}
                        className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-md border cursor-pointer font-label text-label-md ${
                          draft.rating === value
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-outline-variant bg-surface text-on-surface'
                        }`}
                      >
                        <input
                          type="radio"
                          name="story-rating"
                          value={value}
                          checked={draft.rating === value}
                          onChange={() => setDraft((p) => ({ ...p, rating: value }))}
                          aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`}
                          className="sr-only"
                        />
                        <span aria-hidden="true">{value}★</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Your Story ({draft.comment.trim().length}/{STORY_LIMITS.maxComment})
                  </span>
                  <textarea
                    id="story-comment"
                    rows={5}
                    maxLength={STORY_LIMITS.maxComment}
                    value={draft.comment}
                    aria-invalid={invalidField === 'comment'}
                    aria-describedby={describedBy('comment')}
                    onChange={(e) => setDraft((p) => ({ ...p, comment: e.target.value }))}
                    className={`${INPUT_CLASS} py-gutter-sm`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Email (optional, never shown publicly)
                  </span>
                  <input
                    id="story-email"
                    type="email"
                    autoComplete="email"
                    maxLength={255}
                    value={draft.email}
                    aria-invalid={invalidField === 'email'}
                    aria-describedby={describedBy('email')}
                    onChange={(e) => setDraft((p) => ({ ...p, email: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
                <div aria-hidden="true" className="absolute -left-[10000px] w-px h-px overflow-hidden">
                  <label>
                    Website
                    <input
                      type="text"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                    />
                  </label>
                </div>

                {error && (
                  <p id="story-form-error" role="alert" className="font-body text-body-sm text-error">
                    {error}
                  </p>
                )}

                <div className="flex justify-end gap-gutter-sm">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-gutter-lg rounded-md border border-outline bg-surface font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-secondary disabled:opacity-60 transition-colors"
                  >
                    {isSubmitting ? 'Sending…' : 'Submit Story'}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
