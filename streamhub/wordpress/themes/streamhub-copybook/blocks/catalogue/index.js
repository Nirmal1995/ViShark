/**
 * Editor side of the StreamHub courses block: a server-rendered preview and
 * a choice of view. Plain JavaScript on WordPress's globals, so the theme
 * needs no build step.
 */
(function (wp) {
  const { createElement: el } = wp.element;
  const { InspectorControls, useBlockProps } = wp.blockEditor;
  const { PanelBody, SelectControl } = wp.components;
  const ServerSideRender = wp.serverSideRender;

  wp.blocks.registerBlockType('streamhub/catalogue', {
    edit({ attributes, setAttributes }) {
      return el(
        'div',
        useBlockProps(),
        el(
          InspectorControls,
          null,
          el(
            PanelBody,
            { title: 'Show' },
            el(SelectControl, {
              label: 'View',
              value: attributes.view,
              options: [
                { label: 'Courses as covers', value: 'courses' },
                { label: 'Packs', value: 'packs' },
                { label: 'A pile of three covers', value: 'stack' },
              ],
              onChange: (view) => setAttributes({ view }),
            }),
          ),
        ),
        el(ServerSideRender, { block: 'streamhub/catalogue', attributes }),
      );
    },
    save: () => null,
  });
})(window.wp);
