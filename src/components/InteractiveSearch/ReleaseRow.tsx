import Badge from '@app/components/Common/Badge';
import {
  getErrorMessage,
  getGrabErrorHint,
  getProtocolLabel,
  getReleaseTypeLabel,
} from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import { formatBytes } from '@app/utils/numberHelpers';
import type {
  InteractiveSearchGrabError,
  InteractiveSearchRelease,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import { FormattedRelativeTime, useIntl } from 'react-intl';

interface ReleaseRowProps {
  release: InteractiveSearchRelease;
  mediaType: 'movie' | 'tv';
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  disabledReason?: string;
  error?: InteractiveSearchGrabError;
  inputId: string;
  inputName?: string;
  selectionLabel: string;
}

const ReleaseRow = ({
  release,
  mediaType,
  selected,
  onSelect,
  disabled = false,
  disabledReason,
  error,
  inputId,
  inputName,
  selectionLabel,
}: ReleaseRowProps) => {
  const intl = useIntl();
  const reasonId = `${inputId}-reason`;
  const isTorrent = release.protocol?.toLowerCase() === 'torrent';
  const languageNames = release.languages.map((language) => language.name);
  const languages =
    languageNames.length > 0
      ? intl.formatList(languageNames, { type: 'unit' })
      : intl.formatMessage(messages.unknownLanguages);
  const errorMessage = error
    ? getErrorMessage(intl, { message: error.message, code: error.code })
    : null;
  const errorHint = error ? getGrabErrorHint(intl, error) : null;

  return (
    <div
      className={`rounded-lg border p-3 transition sm:p-4 ${
        selected
          ? 'border-indigo-500 bg-indigo-500/10'
          : 'border-gray-700 bg-gray-800/50'
      } ${disabled ? 'opacity-80' : ''}`}
    >
      <div className="flex items-start gap-3">
        <input
          id={inputId}
          type={mediaType === 'movie' ? 'radio' : 'checkbox'}
          name={inputName}
          checked={selected}
          onChange={onSelect}
          disabled={disabled}
          aria-label={selectionLabel}
          aria-describedby={disabled && disabledReason ? reasonId : undefined}
          className={`mt-1 h-4 w-4 flex-shrink-0 cursor-pointer border-gray-500 bg-gray-900 text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${
            mediaType === 'movie' ? 'rounded-full' : 'rounded'
          }`}
        />
        <div className="min-w-0 flex-1">
          <label
            htmlFor={inputId}
            className={`block break-words text-sm font-medium text-gray-100 ${
              disabled
                ? 'cursor-not-allowed text-gray-300'
                : 'cursor-pointer hover:text-white'
            }`}
          >
            {release.title}
          </label>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge badgeType="default">{release.quality.name}</Badge>
            <Badge badgeType={release.rejected ? 'danger' : 'success'}>
              {intl.formatMessage(
                release.rejected ? messages.rejected : messages.allowed
              )}
            </Badge>
            {mediaType === 'tv' && (
              <Badge badgeType="light">
                {getReleaseTypeLabel(intl, release)}
              </Badge>
            )}
            <Badge badgeType="dark">
              {getProtocolLabel(intl, release.protocol)}
            </Badge>
          </div>

          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-gray-400 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.sizeLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">
                {formatBytes(release.size)}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.ageLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">
                <FormattedRelativeTime
                  value={-Math.round(release.ageHours * 3600)}
                  updateIntervalInSeconds={60}
                  numeric="auto"
                />
              </dd>
            </div>
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.languagesLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">{languages}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.customFormatScoreLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">
                {intl.formatNumber(release.customFormatScore)}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.indexerLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">
                {release.indexer || intl.formatMessage(messages.unknownValue)}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium text-gray-300">
                {intl.formatMessage(messages.releaseGroupLabel)}:
              </dt>{' '}
              <dd className="inline text-gray-300">
                {release.releaseGroup ||
                  intl.formatMessage(messages.unknownReleaseGroup)}
              </dd>
            </div>
            {isTorrent && (
              <div>
                <dt className="inline font-medium text-gray-300">
                  {intl.formatMessage(messages.seedersLabel)} /{' '}
                  {intl.formatMessage(messages.leechersLabel)}:
                </dt>{' '}
                <dd className="inline text-gray-300">
                  {release.seeders ?? intl.formatMessage(messages.unknownValue)}{' '}
                  /{' '}
                  {release.leechers ??
                    intl.formatMessage(messages.unknownValue)}
                </dd>
              </div>
            )}
          </dl>

          {release.rejected && release.rejections.length > 0 && (
            <div className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-200">
              <p className="font-semibold text-red-100">
                {intl.formatMessage(messages.rejectionReasons)}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {release.rejections.map((reason, index) => (
                  <li key={`${reason}-${index}`}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {disabled && disabledReason && (
            <p id={reasonId} className="mt-2 text-xs text-yellow-300">
              {disabledReason}
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-red-500/50 bg-red-500/10 p-2 text-xs text-red-200"
            >
              <p className="text-red-100">{errorMessage}</p>
              <p className="mt-0.5 font-mono text-[11px] text-red-300">
                {intl.formatMessage(messages.errorCode, { code: error.code })}
              </p>
              {errorHint && <p className="mt-1 text-red-200">{errorHint}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ReleaseRow;
