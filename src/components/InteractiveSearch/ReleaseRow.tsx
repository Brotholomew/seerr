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
  const unknownValue = intl.formatMessage(messages.unknownValue);
  const seeders =
    isTorrent && release.seeders != null ? release.seeders : unknownValue;
  const leechers =
    isTorrent && release.leechers != null ? release.leechers : unknownValue;
  const columnCount = mediaType === 'tv' ? 13 : 12;
  const hasDetails = Boolean(
    (release.rejected && release.rejections.length > 0) ||
    (disabled && disabledReason) ||
    error
  );
  const cellClass = 'px-2 py-2.5 align-top';
  const rowClass = selected ? 'bg-indigo-500/10' : 'hover:bg-gray-700/20';

  return (
    <>
      <tr
        className={`${rowClass} ${disabled ? 'opacity-80' : ''} transition-colors`}
      >
        <td className={`${cellClass} w-10`}>
          <input
            id={inputId}
            type={mediaType === 'movie' ? 'radio' : 'checkbox'}
            name={inputName}
            checked={selected}
            onChange={onSelect}
            disabled={disabled}
            aria-label={selectionLabel}
            aria-describedby={disabled && disabledReason ? reasonId : undefined}
            className={`mt-0.5 h-4 w-4 cursor-pointer border-gray-500 bg-gray-900 text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${
              mediaType === 'movie' ? 'rounded-full' : 'rounded'
            }`}
          />
        </td>
        <td className={`${cellClass} min-w-[14rem] max-w-[22rem]`}>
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
          <div className="mt-1">
            <Badge badgeType="dark">
              {getProtocolLabel(intl, release.protocol)}
            </Badge>
          </div>
        </td>
        <td className={`${cellClass} whitespace-nowrap`}>
          <Badge badgeType={release.rejected ? 'danger' : 'success'}>
            {intl.formatMessage(
              release.rejected ? messages.rejected : messages.allowed
            )}
          </Badge>
        </td>
        <td className={`${cellClass} whitespace-nowrap`}>
          <Badge badgeType="default">{release.quality.name}</Badge>
        </td>
        {mediaType === 'tv' && (
          <td className={`${cellClass} whitespace-nowrap`}>
            <Badge badgeType="light">
              {getReleaseTypeLabel(intl, release)}
            </Badge>
          </td>
        )}
        <td className={`${cellClass} whitespace-nowrap text-gray-300`}>
          {formatBytes(release.size)}
        </td>
        <td className={`${cellClass} whitespace-nowrap text-gray-300`}>
          <FormattedRelativeTime
            value={-Math.round(release.ageHours * 3600)}
            updateIntervalInSeconds={60}
            numeric="auto"
          />
        </td>
        <td className={`${cellClass} min-w-[8rem] max-w-[12rem] text-gray-300`}>
          <span className="line-clamp-2 break-words" title={languages}>
            {languages}
          </span>
        </td>
        <td className={`${cellClass} whitespace-nowrap text-gray-300`}>
          {intl.formatNumber(release.customFormatScore)}
        </td>
        <td className={`${cellClass} whitespace-nowrap text-gray-300`}>
          {seeders}
        </td>
        <td className={`${cellClass} whitespace-nowrap text-gray-300`}>
          {leechers}
        </td>
        <td className={`${cellClass} max-w-[10rem] truncate text-gray-300`}>
          {release.indexer || unknownValue}
        </td>
        <td className={`${cellClass} max-w-[10rem] truncate text-gray-300`}>
          {release.releaseGroup ||
            intl.formatMessage(messages.unknownReleaseGroup)}
        </td>
      </tr>
      {hasDetails && (
        <tr className={selected ? 'bg-indigo-500/5' : 'bg-gray-900/30'}>
          <td colSpan={columnCount} className="px-3 pb-3 pt-0">
            {release.rejected && release.rejections.length > 0 && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-200">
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
                className="mt-2 rounded-md border border-red-500/50 bg-red-500/10 p-2 text-xs text-red-200"
              >
                <p className="text-red-100">{errorMessage}</p>
                <p className="mt-0.5 font-mono text-[11px] text-red-300">
                  {intl.formatMessage(messages.errorCode, { code: error.code })}
                </p>
                {errorHint && <p className="mt-1 text-red-200">{errorHint}</p>}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
};

export default ReleaseRow;
