import { app } from "../../scripts/app.js";
import { renderjson } from "./renderjson.js";

renderjson.set_sort_objects(true);
renderjson.set_show_to_level(2);

const nodeDefs = await app.getNodeDefs();

if (!document.getElementById("debugger-comfyui-styles")) {
    const stylesheet = document.createElement("link");
    stylesheet.id = "debugger-comfyui-styles";
    stylesheet.rel = "stylesheet";
    stylesheet.href = new URL("./debugger-comfyui.css", import.meta.url).href;
    document.head.append(stylesheet);
}


async function getDebugNode(id, all) {
  try {
    let query = '';
    if(all) {
      query+='all=1&depth=4';
    }
    const response = await fetch(`/custom_nodes/debugger-comfyui/node/${id}?${query}`);

    // Check if the server returned a success status
    if (!response.ok) {
      throw new Error('Network response was not ok');
    }

    // Parse the response as JSON
    const data = await response.json();
    return data;
  } catch (error) {
    console.error('Fetch error:', error);
  }
  return null;
}

class DebugElement {
  constructor(node, data) {
    this.node = node;
    this.data = data;
    this.nodeDef = nodeDefs[node.type];
    this.hasMoreImages = false;
  }

  makeContainer(elem, mess) {
    const container = document.createElement("div");
    const message = document.createElement("p");
    message.className='debugger-message';
    message.innerHTML = mess;
    container.appendChild(elem);
    container.appendChild(message);
    return {container, message };
  }

  makeDebugOutput(output) {
    if(output.wav) {
      const audioSource = `data:audio/mp3;base64,${output.wav}`;
      // 3. Create the audio element programmatically
      const audioElement = document.createElement("audio");
      // 4. Configure the player attributes
      audioElement.src = audioSource;
      audioElement.controls = true; // Enables the visible play/pause/volume UI
      const mess = output.shape[0] > 1 ? `1 out of ${output.len} audios` : ''
      return this.makeContainer(audioElement, mess).container;
    } else if(output.images) {
      const imagesContainer = document.createElement('div');
      for(const imageBase64 of output.images) {
        const imageSource = `data:image/png;base64,${imageBase64}`;
        // 3. Create the image element programmatically
        const imageElement = document.createElement("img");
        // 4. Configure the player attributes
        imageElement.src = imageSource;
        imagesContainer.appendChild(imageElement);
      }

      let mess = '';
      if(output.shape[0] > 1) {
        mess = `${output.shape[0]} images total`;
      }
      if(output.shape[0] > output.images.length) {
        this.hasMoreImages = true;
      }

      return this.makeContainer(imagesContainer, mess).container;
    } else {
      let outputClean = output;
      while(Array.isArray(outputClean) && outputClean.length==1) {
        outputClean = outputClean[0];
      }
      if(typeof outputClean == 'string') {
        if( outputClean[0]=='{'
         && outputClean[outputClean.length-1]=='}'
        ) {
          outputClean = JSON.parse(outputClean);
        }
      }
      const rjson = renderjson(outputClean);
      return rjson;
    }
  }

  makeDebugTables() {
    const tables = document.createElement('div');
    for(const display_id in this.data.outputs) {
      const outputs = this.data.outputs[display_id];
      const table = this.makeDebugTable(outputs, display_id);

      const h3 = document.createElement('h4');
      h3.innerHTML = `Node id: ${display_id}`;
      tables.appendChild(h3);
      tables.appendChild(table);
    }
    const allButton = this.makeAllButton();
    tables.appendChild(allButton);
    return tables;
  }

  getNodeFromLongId(longId) {
    const ids = longId.split(':');
    let subgraph = app.graph;
    let node = null;
    for(const id of ids) {
      node = subgraph.getNodeById(id);
      if(node.subgraph) {
        subgraph=node.subgraph;
      }
    }
    return node;
  }
  getNodeDefFromLongId(longId) {
    const node = this.getNodeFromLongId(longId);
    if(node)
      return nodeDefs[node.type];
    return null;
  }

  makeDebugTable(outputs, longId) {
    const table = document.createElement('table');
    table.className = 'debugger-table';
    let o = 0;
    // for(const output_name of this.nodeDef.output_name) {
    for(const output_data of outputs) {
      const nodeDef = this.nodeDef || this.getNodeDefFromLongId(longId);
      const output_name = nodeDef?.output_name?.[o] || (o+1);
      const tr = table.insertRow(-1);
      // const output_data = outputs[o];
      if(output_data) {
        tr.insertCell(-1).innerHTML = output_name;
        const td = tr.insertCell(-1);
        const rjson = this.makeDebugOutput(output_data);
        this.hideBigNodes(rjson);
        td.appendChild(rjson );
      }
      ++o;
    }
    return table;
  }

  // hide keys with lots of stuff in them at first.
  hideBigNodes(elem) {
    for(const key of elem.querySelectorAll('.key')) {
      const spans=key.nextElementSibling?.nextElementSibling;
      if(spans && spans.children[1]?.children?.length>50) {
        spans.querySelectorAll('.disclosure')?.[1]?.click();
      }
    }
  }

  makeAllButton() {
    const allButton = document.createElement('button');
    allButton.className='debugger-button rounded-lg bg-primary-background text-base-foreground border-none text-sm font-inter px-4';
    allButton.innerHTML = 'Load All';
    allButton.addEventListener('click', () => {
      showDebugNode(this.node, true);
    });
    return allButton;
  }


  makeDebugElement() {
    const tableContainer = document.createElement('div');
    tableContainer.className='debugger-table-container';

    let table;

    if(this.data.messages && this.data.messages.length>0) {
      const pre = document.createElement('pre');
      pre.innerHTML=this.data.messages.join("<br />");
      tableContainer.appendChild(pre);
    } 
    //if(this.nodeDef) {
      table = this.makeDebugTables();
    /*
    } else {
      // just dump the json, can't find the definition of the node
      table = renderjson(this.data.outputs || this.data);
    }
    */

    if(table) {
      tableContainer.appendChild(table);
    }
    return tableContainer;
  }
}

function getSubgraph(node) {
  return window.app.graph.subgraphs.get(node.type);
}
function getSubgraphOutputLink(subgraphNode, slotId) {
  if(!subgraphNode.subgraph) {
    return {node:subgraphNode, slot:slotId};
  }
  // output of subgraph goes into another subgraph
  const outputLink = subgraphNode.subgraph.outputs[slotId]?.getLinks()?.[0];
  if(!outputLink) {
    console.error(`Slot not in subgraph: ${slotId}, subgraph id:${subgraphNode.id}`);
    return null;
  }

  return getSubgraphOutputLink(subgraphNode.subgraph.getNodeById(outputLink.origin_id), outputLink.origin_slot);
}
function getSubgraphOutputNodes(subgraphNode) {
  const subgraph = getSubgraph(subgraphNode);
  if(!subgraph) {
    return [];
  }
  const outputNodes = [];
  for(const output of subgraph.outputs) {
    for(const link of output.getLinks()) {
      const nodeSlot = getSubgraphOutputLink(subgraph.getNodeById(link.origin_id), link.origin_slot);
      if(nodeSlot)
        outputNodes.push(nodeSlot);
      //outputNodes.push({node:subgraph.getNodeById(link.origin_id), slot:link.origin_slot});
    }
  }
  return outputNodes;
}

function getLongNodeId(node) {
  function findSubgraphNode(list, subgraphId, prefix) {
    for(const node of list) {
      const nodePrefixId = `${prefix}${node.id}:`
      if(node.type == subgraphId) {
        return {node, prefix:nodePrefixId};
      }
      if(node.subgraph) {
        const found = findSubgraphNode(node.subgraph.nodes, subgraphId, nodePrefixId);
        if(found) {
          return found;
        }
      }
    }
    return null;
  }

  const subgraph = node.graph;
  // const subgraph = window.app.canvas.subgraph;
  if(subgraph) {
    const subgraphNode = findSubgraphNode(window.app.graph.nodes, subgraph.id, '');
    if(subgraphNode) {
      return `${subgraphNode.prefix}${node.id}`;
    } else {
      console.error(`Could not find subgraph node: ${subgraph.id}`);
    }
  }
  return node.id;
}


class ExtraTab {
  constructor(buttonHTML, id) {
    this.buttonHTML = buttonHTML;
    this.id = id;
    this.buttonId = `tab-${this.id}`;
    this.tabId = `tab-info-${this.id}`;
  }

  setTabButton(tabButton, on) {
    const cssClasses={
      'bg-interface-menu-component-surface-hovered':true,
      'text-text-primary':true,
      'bg-transparent':false,
      'text-text-secondary':false,
      'hover:bg-button-hover-surface':false,
      'focus:bg-button-hover-surface':false,
    };

    for(const cssClass in cssClasses) {
      let classOn = cssClasses[cssClass];
      if(!on) {
        classOn = !classOn;
      }

      if(classOn) {
        tabButton.classList.add(cssClass);
      } else {
        tabButton.classList.remove(cssClass);
      }
    }

    tabButton.setAttribute('data-state',on?"active":'inactive');
    tabButton.setAttribute('aria-selected', on?'true':'false');
  }

  getTabInfo() {
    const tabParameters = document.getElementById('tab-parameters');
    if(!tabParameters) {
      return null;
    }
    const container = tabParameters.parentNode;

    let section = container;
    while(section && section.tagName != 'SECTION') {
      section = section.parentNode;
    }
    if(!section) {
      return null;
    }
    const tabInfoContainer = section.nextSibling;
    let tabInfo = tabInfoContainer.querySelector(`.${this.tabId}`)
    if(!tabInfo) {
      tabInfo = document.createElement('div');
      tabInfo.className = this.tabId;
    }
    tabInfoContainer.insertBefore(tabInfo, tabInfoContainer.children[0]);
    return { tabInfo, container, tabParameters, tabInfoContainer };
  }

  showDebugTabInfo(on) {
    const tabInfoObj = this.getTabInfo();

    if(tabInfoObj) {

      for(const child of tabInfoObj.tabInfoContainer.children) {
        if(on) {
          child.classList.add('hidden');
        } else {
          child.classList.remove('hidden');
        }
      }

      if(on) {
        tabInfoObj.tabInfo.classList.remove('hidden');
      } else {
        tabInfoObj.tabInfo.classList.add('hidden');
      }
    }

  }

  addDebugButton() {
    const tabInfoO = this.getTabInfo();
    if(!tabInfoO) {
      return null;
    }

    const container = tabInfoO.container;
    let debugButton = container.querySelector(`#${this.buttonId}`);
    if(debugButton) {
      return debugButton;
    }
    debugButton = tabInfoO.tabParameters.cloneNode();
    debugButton.innerHTML = this.buttonHTML;
    debugButton.id = `${this.buttonId}`;
    debugButton.setAttribute('aria-controls',`tabpanel-${this.id}`);
    this.setTabButton(debugButton, false);

    for(const button of container.querySelectorAll('button')) {
      button.addEventListener('click',() => {
        this.showDebugTabInfo(false);
        this.setTabButton(debugButton, false);
      });
    }
    debugButton.addEventListener('click',() => {
      // show on pnael
      for(const button of container.querySelectorAll('button')) {
        this.setTabButton(button, false);
      }
      this.showDebugTabInfo(true);
      this.setTabButton(debugButton, true);
      const selected_nodes_keys = Object.keys(app.canvas.selected_nodes);
      if(selected_nodes_keys.length>0) {
        showDebugNode(app.canvas.selected_nodes[selected_nodes_keys[0]]);
      }
    });

    container.insertBefore(debugButton, container.children[0]);

    return debugButton;
  }

  initButtons() {

    const panelButtons = document.querySelectorAll('.icon-\\[lucide--panel-right\\]')
    if(panelButtons.length == 0) {
      return null;
    }
    for(const panelButton of panelButtons) {
      panelButton.parentNode.addEventListener('click', () => {
        this.addDebugButton();

        window.setTimeout(() => {
          this.initButtons();
        },500);
      });
    }
    return this.addDebugButton();
  }

  initButtonsTimer() {
    if(this.initButtons()) {
      return true;
    }
    window.setTimeout(() =>  this.initButtonsTimer(), 200);
    return false;
  }
}



const extraTab=new ExtraTab('&#128269;', 'debug');

async function showDebugNode(node, all) {
  const debugButton = extraTab.addDebugButton();
  if(!debugButton) {
    return false;
  }
  if(debugButton.getAttribute('data-state') !='active') {
    return false;
  }

  if(!node) {
    extraTab.showDebugTabInfo(false);
    return;
  }
  extraTab.showDebugTabInfo(true);
  let ids

  const tabInfoObj = extraTab.getTabInfo();
  let data = null;
  const subgraphOutputNodes = getSubgraphOutputNodes(node);
  if(subgraphOutputNodes.length>0) {
    const longIds = {};
    for(const nodeInfo of subgraphOutputNodes) {
      const longId = getLongNodeId(nodeInfo.node);
      if(!longIds[longId])
        longIds[longId] = [];
      longIds[longId].push(nodeInfo.slot);
    }
    const longSlotIds =[];
    for(const longId in longIds) {
      const slot_ids = longIds[longId];
      longSlotIds.push( longId+'s'+slot_ids.join('s'));
    }
    ids = longSlotIds.join(',');
  } else {
    ids = getLongNodeId(node);
  }

  let loader = tabInfoObj.tabInfoContainer.querySelector('.debugger-loader');
  if(!loader) {
    loader = document.createElement('div');
    loader.className='debugger-loader hidden';
  }
  tabInfoObj.tabInfoContainer.insertBefore(loader, tabInfoObj.tabInfoContainer.children[0]);
  let startLoaderId = window.setTimeout(() => {
    loader.classList.remove('hidden');
    document.body.classList.remove('disable-animations');
    startLoaderId = null;
  }, 500);
  try {
    if(!data) {
      data = await getDebugNode(ids, all);
      if(getSubgraph(node)) {
        if(!data.messages) {
          data.messages = [];
        }
        data.messages.unshift("Select the output node inside the subgraph for more detail");
      }
    }
    if(tabInfoObj) {
      const debugElement = new DebugElement(node, data);
      const table=debugElement.makeDebugElement();
      tabInfoObj.tabInfo.innerHTML='';
      tabInfoObj.tabInfo.appendChild(table);
    }
  } finally {
    if(startLoaderId)
      window.clearTimeout(startLoaderId);
    loader.classList.add('hidden');
    document.body.classList.add('disable-animations');
  }
  return true;
}

function initOnNodeSelect() {
  const oldOnNodeSelect = app.canvas.onNodeSelected;
  const oldOnNodeDeselect = app.canvas.onNodeDeselected;

  function selectChanged(node, oldFunc) {
    try {
      // wait for comfy to display something on the right panel first
      window.setTimeout(() => showDebugNode(node), 0);
    } catch(e) {
      console.error(e);
    }
    if(oldOnNodeSelect)
      return oldFunc.apply(this, arguments);
    return null;
  }

  app.canvas.onNodeSelected =  (node) => selectChanged(node, oldOnNodeSelect);
  app.canvas.onNodeDeselected = (node) => selectChanged(node, oldOnNodeDeselect);
}





app.registerExtension({
  name: "Debugger",
  setup: function() {
    extraTab.initButtonsTimer();
    initOnNodeSelect();
  }
});

