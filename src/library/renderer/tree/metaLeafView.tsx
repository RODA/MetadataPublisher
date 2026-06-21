/** Preact view for a selected metadata leaf and its documentation panels. */

import { ComponentChildren, Fragment, render } from 'preact';
import { LifecycleOwner } from '../lifecycleOwners';

export type MetaLeafRender = (
  view: ComponentChildren,
  container: HTMLElement,
) => void;

export type MetaLeafContentEditorProps = {
  label: string;
  value: string;
  height?: number;
  onCommit: (value: string, height: number) => void;
  onResize: (height: number) => void;
};

export const MetaLeafContentEditor = ({
  label,
  value,
  height,
  onCommit,
  onResize,
}: MetaLeafContentEditorProps) => (
  <div class="form-grid meta-leaf-value-grid" data-meta-leaf-content-view="preact">
    <div class="form-label" data-i18n="page.metadata.content">{label}</div>
    <textarea
      rows={1}
      class="form-control"
      defaultValue={value}
      aria-label={label}
      style={height && height > 0 ? { height: `${height}px` } : undefined}
      onChange={(event) => onCommit(event.currentTarget.value, event.currentTarget.offsetHeight)}
      onBlur={(event) => onCommit(event.currentTarget.value, event.currentTarget.offsetHeight)}
      onMouseUp={(event) => onResize(event.currentTarget.offsetHeight)}
    />
  </div>
);

export const MetaLeafNoValue = () => (
  <div class="meta-leaf-no-value" data-meta-leaf-content-view="preact" />
);

export type MetaLeafAttributeField = {
  key: string;
  label: string;
  value: string;
  values: string[];
  height?: number;
};

export type MetaLeafAttributeGroup = {
  title: string;
  fields: MetaLeafAttributeField[];
};

export type MetaLeafAttributesGridProps = {
  groups: MetaLeafAttributeGroup[];
  onCommit: (key: string, value: string, height?: number) => void;
  onResize: (key: string, height: number) => void;
};

export const MetaLeafAttributesGrid = ({
  groups,
  onCommit,
  onResize,
}: MetaLeafAttributesGridProps) => (
  <Fragment>
    {groups.map((group) => (
      <Fragment key={group.title}>
        <div class="meta-subtitle meta-leaf-attrs-title" data-meta-leaf-attrs-view="preact">
          {group.title}
        </div>
        <div class="form-grid meta-leaf-attrs-grid" data-meta-leaf-attrs-view="preact">
          {group.fields.map((field) => (
            <Fragment key={field.key}>
              <div class="form-label">{field.label}</div>
              {field.values.length ? (
                <select
                  class="form-control"
                  defaultValue={field.value}
                  data-attr-key={field.key}
                  aria-label={field.label}
                  onChange={(event) => onCommit(field.key, event.currentTarget.value)}
                >
                  {field.values.map((value) => (
                    <option value={value} key={value}>{value}</option>
                  ))}
                </select>
              ) : (
                <textarea
                  rows={1}
                  class="form-control"
                  defaultValue={field.value}
                  data-attr-key={field.key}
                  aria-label={field.label}
                  style={field.height && field.height > 0 ? { height: `${field.height}px` } : undefined}
                  onChange={(event) => onCommit(field.key, event.currentTarget.value, event.currentTarget.offsetHeight)}
                  onBlur={(event) => onCommit(field.key, event.currentTarget.value, event.currentTarget.offsetHeight)}
                  onMouseUp={(event) => onResize(field.key, event.currentTarget.offsetHeight)}
                />
              )}
            </Fragment>
          ))}
        </div>
      </Fragment>
    ))}
  </Fragment>
);

const Checkbox = ({
  checked,
  ariaLabel,
  onToggle,
}: {
  checked: boolean;
  ariaLabel: string;
  onToggle: () => void;
}) => (
  <div
    class="custom-checkbox ds-labels-table__checkbox"
    role="checkbox"
    tabIndex={0}
    aria-checked={checked ? 'true' : 'false'}
    aria-label={ariaLabel}
    data-fill="true"
    style="--active-color: #7bb798"
    onClick={(event) => {
      event.stopPropagation();
      onToggle();
    }}
    onKeyDown={(event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        onToggle();
      }
    }}
  >
    <svg
      viewBox="0 0 100 100"
      width="100%"
      height="100%"
      style="overflow: visible; position: absolute; top: -2px; left: -1px"
    >
      <path
        d="M17 45 L45 80 L92 -15"
        stroke="black"
        fill="none"
        class="tick-mark"
      />
    </svg>
  </div>
);

export type MetaLeafSpecAttribute = {
  name: string;
  description?: string;
  checked: boolean;
};

export type MetaLeafSpecGroup = {
  title: string;
  attributes: MetaLeafSpecAttribute[];
};

export type MetaLeafSpecPanelProps = {
  contentChecked: boolean;
  contentLabel: string;
  attributeGroups: MetaLeafSpecGroup[];
  examplesTitle: string;
  examples: string[];
  noExamplesText: string;
  onToggleContent: (checked: boolean) => void;
  onToggleAttribute: (name: string, checked: boolean) => void;
};

export const MetaLeafSpecPanel = ({
  contentChecked,
  contentLabel,
  attributeGroups,
  examplesTitle,
  examples,
  noExamplesText,
  onToggleContent,
  onToggleAttribute,
}: MetaLeafSpecPanelProps) => (
  <div data-meta-leaf-spec-view="preact">
    <label class="picker__checkbox picker__checkbox--inline">
      <Checkbox checked={contentChecked} ariaLabel={contentLabel} onToggle={() => onToggleContent(!contentChecked)} />
      <span
        class="picker__checkbox-label"
        onClick={(event) => {
          event.preventDefault();
          onToggleContent(!contentChecked);
        }}
      >
        {contentLabel}
      </span>
    </label>
    {attributeGroups.map((group) => (
      <Fragment key={group.title}>
        <div class="meta-leaf-section-title" style={{ marginTop: '10px' }}>{group.title}</div>
        {group.attributes.map((attr) => (
          <div class="meta-leaf-attr-row" key={attr.name}>
            <label class="picker__checkbox picker__checkbox--inline">
              <Checkbox checked={attr.checked} ariaLabel={attr.name} onToggle={() => onToggleAttribute(attr.name, !attr.checked)} />
              <span
                class="picker__checkbox-label meta-leaf-attr-name"
                onClick={(event) => {
                  event.preventDefault();
                  onToggleAttribute(attr.name, !attr.checked);
                }}
              >
                {attr.name}
              </span>
            </label>
            {attr.description ? <div class="meta-leaf-attr-desc">{attr.description}</div> : null}
          </div>
        ))}
      </Fragment>
    ))}
    <div class="meta-leaf-section-title" style={{ marginTop: '10px' }}>{examplesTitle}</div>
    {!examples.length
      ? <div class="meta-leaf-description">{noExamplesText}</div>
      : examples.map((example) => <pre class="meta-leaf-spec-example" key={example}>{example}</pre>)}
  </div>
);

export const mountMetaLeafView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: typeof render = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
