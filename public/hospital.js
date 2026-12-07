const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
let type = 'patients';
let editingId = null;

const schemas = {
  patients: {
    title:'Patients',
    columns:{patient_number:'Patient No.',name:'Name',gender:'Gender',phone:'Phone',department:'Department',status:'Status',admitted_at:'Admitted'},
    fields:{patient_number:'Patient number',name:'Full name',dob:'Date of birth',gender:'Gender',phone:'Phone',address:'Address',blood_group:'Blood group',department:'Department',diagnosis:'Diagnosis',status:'Status',admitted_at:'Admitted date'}
  },
  employees: {
    title:'Employees',
    columns:{employee_number:'Employee No.',name:'Name',department:'Department',role:'Role',level:'Level',salary:'Salary',status:'Status'},
    fields:{employee_number:'Employee number',name:'Full name',department:'Department',role:'Role',level:'Level',phone:'Phone',email:'Email',salary:'Salary',status:'Status',hired_at:'Hire date'}
  },
  shifts: {
    title:'Shifts',
    columns:{employee_name:'Employee',shift_date:'Date',shift_type:'Shift',start_time:'Start',end_time:'End',department:'Department',status:'Status'},
    fields:{employee_name:'Employee name',shift_date:'Shift date',shift_type:'Shift type',start_time:'Start time',end_time:'End time',department:'Department',status:'Status'}
  },
  supplies: {
    title:'Supplies',
    columns:{item_name:'Item',category:'Category',quantity:'Quantity',unit:'Unit',reorder_level:'Reorder',supplier:'Supplier',location:'Location',status:'Status'},
    fields:{item_name:'Item name',category:'Category',quantity:'Quantity',unit:'Unit',reorder_level:'Reorder level',supplier:'Supplier',location:'Location',expiry_date:'Expiry date',status:'Status'}
  },
  food: {
    title:'Food',
    columns:{meal_name:'Meal',meal_type:'Type',category:'Category',quantity:'Quantity',unit:'Unit',serving_date:'Serving date',dietary_notes:'Dietary notes',status:'Status'},
    fields:{meal_name:'Meal name',meal_type:'Meal type',category:'Category',quantity:'Quantity',unit:'Unit',serving_date:'Serving date',dietary_notes:'Dietary notes',status:'Status'}
  },
  vehicles: {
    title:'Vehicles',
    columns:{vehicle_number:'Vehicle No.',name:'Vehicle',vehicle_type:'Type',driver_name:'Driver',department:'Department',status:'Status',fuel_level:'Fuel %',next_service:'Next service'},
    fields:{vehicle_number:'Vehicle number',name:'Vehicle name',vehicle_type:'Vehicle type',driver_name:'Driver',department:'Department',status:'Status',fuel_level:'Fuel level %',last_service:'Last service',next_service:'Next service'}
  }
};

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}

async function loadDashboard() {
  const d = await api('/api/hospital/dashboard');
  $('#kpis').innerHTML = [
    ['Patients',d.admitted+' / '+d.patients],['Employees',d.activeEmployees+' / '+d.employees],
    ['Payroll',d.payroll.toLocaleString()],['Low supplies',d.lowSupplies],['Vehicles',d.vehicles]
  ].map(([label,value])=>`<div class="kpi"><span>${label}</span><strong>${value}</strong></div>`).join('');
}

async function loadRecords() {
  const rows = await api('/api/hospital/'+type);
  const schema = schemas[type];
  $('#title').textContent = schema.title;
  $('#thead').innerHTML = '<tr>'+Object.values(schema.columns).map(v=>`<th>${v}</th>`).join('')+'<th>Actions</th></tr>';
  $('#tbody').innerHTML = rows.map(r=>'<tr>'+Object.keys(schema.columns).map(k=>`<td>${r[k] ?? ''}</td>`).join('')+`<td class="actions"><button data-edit="${r.id}">Edit</button><button class="delete" data-delete="${r.id}">Delete</button></td></tr>`).join('');
  $('#tbody').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openForm(b.dataset.edit));
  $('#tbody').querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>remove(b.dataset.delete));
}

function openForm(id=null) {
  editingId = id;
  const schema = schemas[type];
  $('#form-title').textContent=(id?'Edit ':'Add ')+schema.title;
  $('#fields').innerHTML=Object.entries(schema.fields).map(([key,label])=>{
    const dateType=key.includes('date')||key.includes('at')?'date':'text';
    return `<label>${label}<input name="${key}" type="${key.includes('salary')||key.includes('quantity')||key.includes('level')||key.includes('fuel')?'number':dateType}"></label>`;
  }).join('');
  if(id) api('/api/hospital/'+type+'/'+id).then(r=>Object.entries(r).forEach(([k,v])=>{const el=$('#fields [name="'+k+'"]');if(el)el.value=v??'';})).catch(alert);
  $('#dialog').showModal();
}

async function remove(id) {
  if(!confirm('Delete this record?')) return;
  await api('/api/hospital/'+type+'/'+id,{method:'DELETE'});
  await loadRecords(); await loadDashboard();
}

$('#tabs').onclick=e=>{
  if(!e.target.dataset.type)return;
  type=e.target.dataset.type;
  $$('#tabs button').forEach(b=>b.classList.toggle('active',b===e.target));
  loadRecords();
};
$('#add').onclick=()=>openForm();
$('#close').onclick=()=>$('#dialog').close();
$('#form').onsubmit=async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(e.target).entries());
  try{
    if(editingId) await api('/api/hospital/'+type+'/'+editingId,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    else await api('/api/hospital/'+type,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    $('#dialog').close();
    await loadRecords(); await loadDashboard();
  }catch(err){alert(err.message)}
};

loadDashboard();
loadRecords();
